import { parseAddress } from "./address";
import { resolveOwner, type OwnerSource } from "./channel";
import { senderVerdict } from "./verdict";
import type {
  ChannelAdapter,
  ChannelStore,
  ClaimedMessage,
  Clock,
  FetchedMessage,
  InboundMessage,
} from "./types";

export const DEFAULT_POLL_INTERVAL_MS = 60_000;
export const DEFAULT_HANDLER_TIMEOUT_MS = 10 * 60_000;
export const DEFAULT_STOP_GRACE_MS = 10_000;
export const INTERRUPTED_ERROR =
  "The process stopped while this message was being handled; it is not retried.";

export type RejectReason = "stranger" | "malware";

/** A rejected message's identity. Its content never leaves the package. */
export interface RejectedMessage {
  channel: string;
  messageId: string;
  receivedAt: Date;
  reason: RejectReason;
}

export type PollerErrorPhase = "list" | "fetch" | "handle" | "record";

export interface HandlerContext {
  /** Aborted on timeout or shutdown. */
  signal: AbortSignal;
}

export type MessageHandler = (message: InboundMessage, ctx: HandlerContext) => Promise<void>;

export interface PollerOptions {
  adapter: ChannelAdapter;
  store: ChannelStore;
  owner: OwnerSource;
  handle: MessageHandler;
  clock?: Clock;
  intervalMs?: number;
  handlerTimeoutMs?: number;
  onRejected?: (message: RejectedMessage) => void;
  /** A claim a previous process (or a stop) left mid-handling, now settled `failed`. */
  onInterrupted?: (claim: ClaimedMessage) => void;
  onError?: (error: unknown, context: { phase: PollerErrorPhase; messageId?: string }) => void;
}

export type TickResult =
  | { skipped: "no_owner" | "cannot_receive" }
  | { handled: string[]; failed: string[]; rejected: string[]; interrupted: string[] };

export interface InboxPoller {
  /** One pass: settle interrupted claims, then fetch, claim and handle new messages in order. */
  tick(): Promise<TickResult>;
  start(): void;
  /** Stop polling; give the message in hand `graceMs`, then abort it (it stays interrupted). */
  stop(graceMs?: number): Promise<void>;
}

const systemClock: Clock = { now: () => new Date() };
const TIMEOUT = Symbol("timeout");

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createInboxPoller(opts: PollerOptions): InboxPoller {
  const { adapter, store } = opts;
  const channel = adapter.name;
  const clock = opts.clock ?? systemClock;
  const intervalMs = opts.intervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const handlerTimeoutMs = opts.handlerTimeoutMs ?? DEFAULT_HANDLER_TIMEOUT_MS;
  const report = opts.onError ?? (() => {});
  const bootedAt = clock.now();
  // Claims this instance's own stop() abandoned: settled by a later tick of the same instance.
  const abandoned = new Set<string>();
  let shutdown = new AbortController();
  let timer: ReturnType<typeof setInterval> | undefined;
  let ticking: Promise<TickResult> | undefined;

  async function settleInterrupted(): Promise<string[]> {
    const settled: string[] = [];
    for (const claim of await store.listProcessing(channel)) {
      const leftBehind =
        claim.claimedAt.getTime() < bootedAt.getTime() || abandoned.has(claim.messageId);
      if (!leftBehind) continue;
      const ok = await store.settle(channel, claim.messageId, {
        status: "failed",
        error: INTERRUPTED_ERROR,
        settledAt: clock.now(),
      });
      abandoned.delete(claim.messageId);
      if (!ok) continue;
      settled.push(claim.messageId);
      opts.onInterrupted?.({ ...claim, status: "failed", error: INTERRUPTED_ERROR });
    }
    return settled;
  }

  async function fetchNew(): Promise<FetchedMessage[] | null> {
    let ids: string[];
    try {
      ids = [...new Set(await adapter.listRecent(shutdown.signal))];
    } catch (error) {
      report(error, { phase: "list" });
      return null;
    }
    const known = ids.length > 0 ? await store.known(channel, ids) : new Set<string>();
    const fetched: FetchedMessage[] = [];
    for (const id of ids) {
      if (known.has(id) || shutdown.signal.aborted) continue;
      try {
        fetched.push(await adapter.fetch(id, shutdown.signal));
      } catch (error) {
        report(error, { phase: "fetch", messageId: id }); // unclaimed: tried again next poll
      }
    }
    return fetched.sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
  }

  async function runHandler(inbound: InboundMessage): Promise<"done" | "shutdown" | Error> {
    const controller = new AbortController();
    const onShutdown = () => controller.abort();
    shutdown.signal.addEventListener("abort", onShutdown, { once: true });
    const deadline = setTimeout(() => controller.abort(TIMEOUT), handlerTimeoutMs);
    const aborted = new Promise<"shutdown" | Error>((resolve) =>
      controller.signal.addEventListener(
        "abort",
        () =>
          resolve(
            controller.signal.reason === TIMEOUT
              ? new Error(`Timed out after ${handlerTimeoutMs} ms.`)
              : "shutdown",
          ),
        { once: true },
      ),
    );
    const handled = opts.handle(inbound, { signal: controller.signal }).then(
      () => "done" as const,
      (error: unknown) => (error instanceof Error ? error : new Error(message(error))),
    );
    try {
      return await Promise.race([handled, aborted]);
    } finally {
      clearTimeout(deadline);
      shutdown.signal.removeEventListener("abort", onShutdown);
    }
  }

  async function pass(): Promise<TickResult> {
    if (!adapter.capabilities.receive) return { skipped: "cannot_receive" };
    const owner = await resolveOwner(opts.owner);
    if (!owner) return { skipped: "no_owner" };

    const result = {
      handled: [] as string[],
      failed: [] as string[],
      rejected: [] as string[],
      interrupted: await settleInterrupted(),
    };
    const fetched = await fetchNew();
    if (!fetched) return result;

    for (const msg of fetched) {
      if (shutdown.signal.aborted) break;
      const verdict = senderVerdict({
        from: msg.from,
        owner,
        auth: msg.auth,
        authenticatesSender: adapter.capabilities.authenticatesSender,
      });
      const claimed = await store.claim({
        channel,
        messageId: msg.id,
        threadId: msg.threadId,
        verdict,
        receivedAt: msg.receivedAt,
        claimedAt: clock.now(),
      });
      if (!claimed) continue; // taken by another process

      if (verdict === "stranger" || msg.malware === "fail") {
        const reason: RejectReason = verdict === "stranger" ? "stranger" : "malware";
        await store.settle(channel, msg.id, {
          status: "rejected",
          error: reason,
          settledAt: clock.now(),
        });
        result.rejected.push(msg.id);
        opts.onRejected?.({ channel, messageId: msg.id, receivedAt: msg.receivedAt, reason });
        continue;
      }

      const inbound: InboundMessage = {
        ...msg,
        channel,
        from: parseAddress(msg.from)!,
        verdict,
      };
      const outcome = await runHandler(inbound);
      if (outcome === "shutdown") {
        abandoned.add(msg.id); // stays `processing`; the next tick settles it as interrupted
        break;
      }
      if (outcome === "done") {
        await store.settle(channel, msg.id, { status: "handled", settledAt: clock.now() });
        result.handled.push(msg.id);
      } else {
        report(outcome, { phase: "handle", messageId: msg.id });
        await store.settle(channel, msg.id, {
          status: "failed",
          error: outcome.message,
          settledAt: clock.now(),
        });
        result.failed.push(msg.id);
      }
    }
    return result;
  }

  const poller: InboxPoller = {
    tick() {
      ticking ??= pass().finally(() => {
        ticking = undefined;
      });
      return ticking;
    },

    start() {
      if (timer) return;
      if (shutdown.signal.aborted) shutdown = new AbortController();
      const safeTick = () => {
        poller.tick().catch((e) => report(e, { phase: "record" }));
      };
      safeTick();
      timer = setInterval(safeTick, intervalMs);
      timer.unref?.();
    },

    async stop(graceMs = DEFAULT_STOP_GRACE_MS) {
      if (timer) clearInterval(timer);
      timer = undefined;
      const current = ticking;
      if (current) {
        let grace: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          current.catch(() => {}),
          new Promise<void>((resolve) => (grace = setTimeout(resolve, graceMs))),
        ]);
        clearTimeout(grace);
      }
      shutdown.abort();
      await current?.catch(() => {});
    },
  };
  return poller;
}
