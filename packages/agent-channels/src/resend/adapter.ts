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

export const DEFAULT_THREADS_PER_POLL = 10;
/** The inbox's own agent is re-checked this often; it can be switched on at any time. */
export const AGENT_CHECK_TTL_MS = 10 * 60_000;
const MAX_THREAD_PAGES = 5;
const LISTED_FOLDERS = "inbox,archive,spam";

export interface ResendAdapterOptions extends ClientOptions {
  /** The inbox's id or email address. */
  inbox: string;
  /** The channel's name in the store and grants. Default `email`. */
  name?: string;
  /** Most recently active threads read per poll. Default 10. */
  threadsPerPoll?: number;
  /** For tests. */
  now?: () => number;
  /** For tests: a client other than the fetch-based one. */
  client?: ResendClient;
}

export function createResendAdapter(opts: ResendAdapterOptions): ChannelAdapter {
  const client = opts.client ?? createResendClient(opts);
  const inbox = encodeURIComponent(opts.inbox);
  const threadsPerPoll = Math.min(
    Math.max(1, opts.threadsPerPoll ?? DEFAULT_THREADS_PER_POLL),
    100,
  );
  const now = opts.now ?? Date.now;

  // Which thread each listed message is in: the receiving API doesn't say.
  const threadOf = new Map<string, string>();
  // A thread's inbound ids as of its last activity, so an unchanged thread isn't re-read.
  const threadCache = new Map<string, { receivedAt: string; ids: string[] }>();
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

  async function inboundIds(thread: ResendThread, signal: AbortSignal): Promise<string[]> {
    const cached = threadCache.get(thread.id);
    if (cached && cached.receivedAt === thread.received_at) return cached.ids;
    const ids: string[] = [];
    let after: string | undefined;
    for (let page = 0; page < MAX_THREAD_PAGES; page++) {
      const list = await client.request<ResendList<ResendThreadEmail>>(
        `/inboxes/${inbox}/threads/${encodeURIComponent(thread.id)}/emails`,
        { query: { limit: 100, after }, signal },
      );
      for (const email of list.data) {
        if (email.direction === "inbound") ids.push(email.id);
      }
      if (!list.has_more || list.data.length === 0) break;
      after = list.data[list.data.length - 1].id;
    }
    threadCache.set(thread.id, { receivedAt: thread.received_at, ids });
    return ids;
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
      const threads = await client.request<ResendList<ResendThread>>(`/inboxes/${inbox}/threads`, {
        query: { folders: LISTED_FOLDERS, limit: threadsPerPoll },
        signal,
      });
      const ids: string[] = [];
      for (const thread of threads.data) {
        if (since && Date.parse(thread.received_at) < since.getTime()) continue;
        for (const id of await inboundIds(thread, signal)) {
          threadOf.set(id, thread.id);
          ids.push(id);
        }
      }
      return ids;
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

    async reply({ to, target, message }) {
      const original = await client.request<ResendReceivedEmail>(
        `/emails/receiving/${encodeURIComponent(target.id)}`,
      );
      // Resend's reply goes to Reply-To, else the sender. Use it only when that is `to` alone.
      if (!repliesOnlyTo(original, to)) {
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

/** Whether Resend's thread reply to `email` would reach `to` and nobody else. */
export function repliesOnlyTo(email: Pick<ResendReceivedEmail, "from" | "reply_to">, to: string) {
  const replyTo = email.reply_to ?? [];
  const recipients = replyTo.length > 0 ? replyTo : [email.from];
  return recipients.length > 0 && recipients.every((r) => parseAddress(r) === to);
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
  const raw = headers?.["x-ses-virus-verdict"];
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
