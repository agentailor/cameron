import { parseAddress } from "../address";
import type {
  AuthResult,
  ChannelAdapter,
  FetchedMessage,
  OutboundMessage,
  ScanResult,
} from "../types";
import { createResendClient, ResendError, type ClientOptions, type ResendClient } from "./client";
import type {
  ResendAgent,
  ResendAuthResult,
  ResendAttachment,
  ResendInbox,
  ResendList,
  ResendReceivedEmail,
  ResendThread,
  ResendThreadEmail,
} from "./types";

/** The inbox's own agent is re-checked this often; it can be switched on at any time. */
export const AGENT_CHECK_TTL_MS = 10 * 60_000;
/** Pages of 100 threads read per poll: every thread active since the cutoff, up to 1,000. */
export const MAX_THREAD_PAGES = 10;
/** Pages of 100 emails read per thread per poll; a longer thread continues next poll. */
export const MAX_EMAIL_PAGES = 5;
const PAGE_SIZE = 100;
const LISTED_FOLDERS = "inbox,archive,spam";

interface ThreadState {
  /** The thread's last activity when it was last read. */
  receivedAt: string;
  ids: string[];
  /** The newest email read so far: the next read continues after it. */
  lastId?: string;
  /** False while a long thread still has unread pages. */
  complete: boolean;
}

export interface ResendAdapterOptions extends ClientOptions {
  /** The inbox's id or email address. */
  inbox: string;
  /** The channel's name in the store and grants. Default `email`. */
  name?: string;
  /** For tests. */
  now?: () => number;
  /** For tests: a client other than the fetch-based one. */
  client?: ResendClient;
}

export function createResendAdapter(opts: ResendAdapterOptions): ChannelAdapter {
  const client = opts.client ?? createResendClient(opts);
  const inbox = encodeURIComponent(opts.inbox);
  const now = opts.now ?? Date.now;

  // Which thread each message of the last listing is in: the receiving API doesn't say.
  let threadOf = new Map<string, string>();
  // Threads of the last listing, so an unchanged thread isn't re-read. Pruned every listing.
  let threads = new Map<string, ThreadState>();
  let agentCheckedAt = -Infinity;
  let inboxInfo: Promise<ResendInbox> | undefined;

  async function assertAgentOff(signal: AbortSignal): Promise<void> {
    if (now() - agentCheckedAt < AGENT_CHECK_TTL_MS) return;
    const agent = await client.request<ResendAgent>(`/inboxes/${inbox}/agent`, { signal });
    if (agent.actions && agent.actions.length > 0) {
      throw new ResendError(
        "inbox_agent_enabled",
        `The inbox's own agent has actions on (${agent.actions.join(", ")}). It can archive, ` +
          "forward or delete mail before it is read here; turn its actions off in Resend.",
      );
    }
    agentCheckedAt = now();
  }

  /** The thread's inbound ids since `since`, reading only emails newer than the last read. */
  async function inboundIds(
    thread: ResendThread,
    state: ThreadState | undefined,
    since: Date | undefined,
    signal: AbortSignal,
  ): Promise<ThreadState> {
    if (state?.complete && state.receivedAt === thread.received_at) return state;
    const next: ThreadState = {
      receivedAt: thread.received_at,
      ids: [...(state?.ids ?? [])],
      lastId: state?.lastId,
      complete: false,
    };
    for (let page = 0; page < MAX_EMAIL_PAGES; page++) {
      const list = await client.request<ResendList<ResendThreadEmail>>(
        `/inboxes/${inbox}/threads/${encodeURIComponent(thread.id)}/emails`,
        { query: { limit: PAGE_SIZE, after: next.lastId }, signal }, // after = newer, oldest first
      );
      for (const email of list.data) {
        next.lastId = email.id;
        const recent = !since || Date.parse(email.received_at) >= since.getTime();
        if (email.direction === "inbound" && recent) next.ids.push(email.id);
      }
      if (!list.has_more || list.data.length === 0) {
        next.complete = true;
        break;
      }
    }
    return next;
  }

  async function download(emailId: string, attachmentId: string, signal?: AbortSignal) {
    const meta = await client.request<ResendAttachment>(
      `/emails/receiving/${encodeURIComponent(emailId)}/attachments/${encodeURIComponent(attachmentId)}`,
      { signal },
    );
    return client.download(meta.download_url, signal);
  }

  function info(): Promise<ResendInbox> {
    inboxInfo ??= client.request<ResendInbox>(`/inboxes/${inbox}`).catch((error) => {
      inboxInfo = undefined; // retry on the next send
      throw error;
    });
    return inboxInfo;
  }

  async function sendNew(to: string, message: OutboundMessage, subject: string) {
    const box = await info();
    const from = box.from_name ? `${box.from_name} <${box.email_address}>` : box.email_address;
    return client.request<{ id: string }>("/emails", {
      method: "POST",
      body: { from, to: [to], subject, text: message.text, html: message.html },
      idempotencyKey: message.idempotencyKey,
    });
  }

  return {
    name: opts.name ?? "email",
    capabilities: { send: true, receive: true, buttons: false, authenticatesSender: true },

    async listRecent(signal, { since } = {}) {
      await assertAgentOff(signal);
      const seen = new Map<string, ThreadState>();
      const where = new Map<string, string>();
      let after: string | undefined;
      // Most recently active first: page until a thread idle since the cutoff, or the end.
      pages: for (let page = 0; page < MAX_THREAD_PAGES; page++) {
        const list = await client.request<ResendList<ResendThread>>(`/inboxes/${inbox}/threads`, {
          query: { folders: LISTED_FOLDERS, limit: PAGE_SIZE, after },
          signal,
        });
        for (const thread of list.data) {
          if (since && Date.parse(thread.received_at) < since.getTime()) break pages;
          const state = await inboundIds(thread, threads.get(thread.id), since, signal);
          threads.set(thread.id, state); // kept even if a later page fails
          seen.set(thread.id, state);
          for (const id of state.ids) where.set(id, thread.id);
        }
        if (!list.has_more || list.data.length === 0) break;
        after = list.data[list.data.length - 1].id;
      }
      threads = seen;
      threadOf = where;
      return [...where.keys()];
    },

    async fetch(id, signal) {
      const threadId = threadOf.get(id);
      if (!threadId) {
        throw new ResendError("unknown_thread", `Message ${id} wasn't listed in a thread.`);
      }
      const email = await client.request<ResendReceivedEmail>(
        `/emails/receiving/${encodeURIComponent(id)}`,
        { signal },
      );
      return toFetched(email, threadId, download);
    },

    async send({ to, message }) {
      return sendNew(to, message, message.subject);
    },

    async reply({ to, owners, target, message }) {
      const original = await client.request<ResendReceivedEmail>(
        `/emails/receiving/${encodeURIComponent(target.id)}`,
      );
      // Resend's reply goes to Reply-To, else the sender. Use it only when that is one owner
      // address alone; otherwise a new email to `to`.
      if (!repliesOnlyToOwner(original, owners)) {
        return sendNew(to, message, message.subject || `Re: ${original.subject ?? ""}`.trim());
      }
      return client.request<{ id: string }>(
        `/inboxes/${inbox}/threads/${encodeURIComponent(target.threadId)}/emails/${encodeURIComponent(target.id)}/reply`,
        {
          method: "POST",
          body: { text: message.text, html: message.html, subject: message.subject || undefined },
          idempotencyKey: message.idempotencyKey,
        },
      );
    },
  };
}

/**
 * Whether Resend's thread reply to `email` would reach exactly one address, and that address is
 * one of the owner's. Two owner addresses at once is refused too: a reply goes to one.
 */
export function repliesOnlyToOwner(
  email: Pick<ResendReceivedEmail, "from" | "reply_to">,
  owners: readonly string[],
) {
  const replyTo = email.reply_to ?? [];
  const recipients = (replyTo.length > 0 ? replyTo : [email.from]).map(parseAddress);
  return recipients.length === 1 && recipients[0] !== null && owners.includes(recipients[0]);
}

export function toAuthResult(value: ResendAuthResult | undefined): AuthResult {
  switch (value) {
    case "pass":
    case "fail":
      return value;
    case "gray":
      return "neutral";
    default:
      return "unknown";
  }
}

/** SES's virus verdict. Advisory: only a FAIL is acted on (a sender could add a fake PASS). */
export function toMalwareScan(headers: ResendReceivedEmail["headers"]): ScanResult {
  const key = Object.keys(headers ?? {}).find((k) => k.toLowerCase() === "x-ses-virus-verdict");
  const raw = key ? headers![key] : undefined;
  const values = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).map((v) =>
    String(v).trim().toUpperCase(),
  );
  if (values.length === 0) return "unknown";
  return values.every((v) => v === "PASS") ? "pass" : "fail";
}

export function toFetched(
  email: ResendReceivedEmail,
  threadId: string,
  download: (emailId: string, attachmentId: string, signal?: AbortSignal) => Promise<Uint8Array>,
): FetchedMessage {
  const auth = email.authentication;
  return {
    id: email.id,
    threadId,
    receivedAt: new Date(email.created_at),
    from: email.from,
    auth: auth
      ? {
          spf: toAuthResult(auth.spf),
          dkim: toAuthResult(auth.dkim),
          dmarc: toAuthResult(auth.dmarc),
        }
      : null,
    subject: email.subject ?? "",
    text: email.text ?? "",
    ...(email.html ? { html: email.html } : {}),
    attachments: (email.attachments ?? []).map((a) => ({
      id: a.id,
      filename: a.filename ?? "attachment",
      contentType: a.content_type ?? "application/octet-stream",
      size: a.size ?? 0,
      download: (signal?: AbortSignal) => download(email.id, a.id, signal),
    })),
    malware: toMalwareScan(email.headers),
  };
}
