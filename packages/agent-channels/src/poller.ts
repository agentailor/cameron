import { parseAddress } from "./address";
import { resolveOwners, type OwnerSource } from "./channel";
import { senderVerdict } from "./verdict";
import type {
  ChannelAdapter,
  ChannelStore,
  ClaimStatus,
  ClaimedMessage,
  Clock,
  FetchedMessage,
  InboundMessage,
} from "./types";

export const DEFAULT_POLL_INTERVAL_MS = 60_000;
export const DEFAULT_HANDLER_TIMEOUT_MS = 10 * 60_000;
/** Added to the handler timeout: a claim older than both can't still be running anywhere. */
export const STALE_CLAIM_MARGIN_MS = 60_000;
export const DEFAULT_STOP_GRACE_MS = 10_000;
const MAX_TOO_OLD = 10_000;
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
  /**
   * Mail received before this is never claimed, e.g. when the owner turned the channel on, so an
   * inbox's history isn't handled as new. Read each pass.
   */
  notBefore?: () => Date | null | undefined | Promise<Date | null | undefined>;
  onRejected?: (message: RejectedMessage) => void;
  /** A claim left `processing` by a dead process (or this one's stop), now settled `failed`. */
  onInterrupted?: (claim: ClaimedMessage) => void;
  onError?: (error: unknown, context: { phase: PollerErrorPhase; messageId?: string }) => void;
}

export type SkipReason =
  | "stopped"
  | "cannot_receive"
  | "no_owner"
  /** A timed-out or aborted handler is still running; nothing else starts until it ends. */
  | "busy"
  /** An earlier outcome still can't be recorded. */
  | "store_unavailable";

export type TickResult =
  | { skipped: SkipReason }
  | { handled: string[]; failed: string[]; rejected: string[]; interrupted: string[] };

export interface InboxPoller {
  /** One pass: record pending outcomes, settle interrupted claims, then handle new messages. */
  tick(): Promise<TickResult>;
  start(): void;
  /** Stop polling; give the message in hand `graceMs`, then abort it. */
  stop(graceMs?: number): Promise<void>;
}

const systemClock: Clock = { now: () => new Date() };
const TIMEOUT = Symbol("timeout");

type Settled = { kind: "done" } | { kind: "error"; error: Error };
type Attempt =
  | Settled
  | { kind: "timeout"; running: Promise<Settled> }
  | { kind: "shutdown"; running: Promise<Settled> };
type Write = { status: Exclude<ClaimStatus, "processing">; error?: string; settledAt: Date };

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

export function createInboxPoller(opts: PollerOptions): InboxPoller {
  const { adapter, store } = opts;
  const channel = adapter.name;
  const clock = opts.clock ?? systemClock;
  const intervalMs = opts.intervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const handlerTimeoutMs = opts.handlerTimeoutMs ?? DEFAULT_HANDLER_TIMEOUT_MS;
  const staleAfterMs = handlerTimeoutMs + STALE_CLAIM_MARGIN_MS;
  const report = opts.onError ?? (() => {});
  // Claims this instance's stop() abandoned: no handler of ours is still on them.
  const abandoned = new Set<string>();
  // Ids fetched and found older than `notBefore`: never claimed, so the store can't skip them.
  const tooOld = new Set<string>();
  // Outcomes whose write failed, retried before anything else.
  const unrecorded = new Map<string, Write>();
  let busy: Promise<void> | undefined;
  let stopped = false;
  let shutdown = new AbortController();
  let timer: ReturnType<typeof setInterval> | undefined;
  let ticking: Promise<TickResult> | undefined;

  async function record(messageId: string, write: Write): Promise<boolean> {
    try {
      await store.settle(channel, messageId, write);
      return true;
    } catch (error) {
      unrecorded.set(messageId, write);
      report(error, { phase: "record", messageId });
      return false;
    }
  }

  async function flushUnrecorded(): Promise<boolean> {
    for (const [messageId, write] of unrecorded) {
      try {
        await store.settle(channel, messageId, write);
        unrecorded.delete(messageId);
      } catch (error) {
        report(error, { phase: "record", messageId });
        return false;
      }
    }
    return true;
  }

  async function settleInterrupted(): Promise<string[]> {
    const settled: string[] = [];
    const cutoff = clock.now().getTime() - staleAfterMs;
    for (const claim of await store.listProcessing(channel)) {
      if (claim.claimedAt.getTime() > cutoff && !abandoned.has(claim.messageId)) continue;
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

  async function fetchNew(since: Date | undefined): Promise<FetchedMessage[] | null> {
    let ids: string[];
    try {
      ids = [...new Set(await adapter.listRecent(shutdown.signal, since ? { since } : {}))];
    } catch (error) {
      report(error, { phase: "list" });
      return null;
    }
    const known = ids.length > 0 ? await store.known(channel, ids) : new Set<string>();
    const fetched: FetchedMessage[] = [];
    for (const id of ids) {
      if (known.has(id) || tooOld.has(id) || shutdown.signal.aborted) continue;
      try {
        const msg = await adapter.fetch(id, shutdown.signal);
        if (!since || msg.receivedAt.getTime() >= since.getTime()) {
          fetched.push(msg);
        } else {
          if (tooOld.size >= MAX_TOO_OLD) tooOld.clear();
          tooOld.add(id);
        }
      } catch (error) {
        report(error, { phase: "fetch", messageId: id }); // unclaimed: tried again next poll
      }
    }
    return fetched.sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
  }

  /** Call only right after checking `shutdown` is not aborted, with no await in between. */
  async function runHandler(inbound: InboundMessage): Promise<Attempt> {
    const controller = new AbortController();
    const onShutdown = () => controller.abort();
    shutdown.signal.addEventListener("abort", onShutdown, { once: true });
    const deadline = setTimeout(() => controller.abort(TIMEOUT), handlerTimeoutMs);
    const running: Promise<Settled> = Promise.resolve()
      .then(() => opts.handle(inbound, { signal: controller.signal }))
      .then(
        () => ({ kind: "done" }) as const,
        (error: unknown) => ({ kind: "error", error: toError(error) }) as const,
      );
    const aborted = new Promise<Attempt>((resolve) =>
      controller.signal.addEventListener(
        "abort",
        () =>
          resolve({
            kind: controller.signal.reason === TIMEOUT ? "timeout" : "shutdown",
            running,
          }),
        { once: true },
      ),
    );
    try {
      return await Promise.race([running, aborted]);
    } finally {
      clearTimeout(deadline);
      shutdown.signal.removeEventListener("abort", onShutdown);
    }
  }

  /** Nothing else starts until a handler we stopped waiting for has really ended. */
  function holdUntil(running: Promise<Settled>, after?: (settled: Settled) => Promise<void>) {
    busy = running
      .then(async (settled) => {
        if (settled.kind === "error") report(settled.error, { phase: "handle" });
        await after?.(settled);
      })
      .catch((error) => report(error, { phase: "record" }))
      .finally(() => {
        busy = undefined;
      });
  }

  async function pass(): Promise<TickResult> {
    if (stopped) return { skipped: "stopped" };
    if (busy) return { skipped: "busy" };
    if (!adapter.capabilities.receive) return { skipped: "cannot_receive" };
    const owners = await resolveOwners(opts.owner);
    if (!owners) return { skipped: "no_owner" };
    if (!(await flushUnrecorded())) return { skipped: "store_unavailable" };

    const result = {
      handled: [] as string[],
      failed: [] as string[],
      rejected: [] as string[],
      interrupted: await settleInterrupted(),
    };
    const fetched = await fetchNew((await opts.notBefore?.()) ?? undefined);
    if (!fetched) return result;

    for (const msg of fetched) {
      if (shutdown.signal.aborted) break;
      const verdict = senderVerdict({
        from: msg.from,
        owners,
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
      if (shutdown.signal.aborted) {
        await store.release(channel, msg.id); // nothing ran: the next start picks it up
        break;
      }

      if (verdict === "stranger" || msg.malware === "fail") {
        const reason: RejectReason = verdict === "stranger" ? "stranger" : "malware";
        result.rejected.push(msg.id);
        opts.onRejected?.({ channel, messageId: msg.id, receivedAt: msg.receivedAt, reason });
        const ok = await record(msg.id, {
          status: "rejected",
          error: reason,
          settledAt: clock.now(),
        });
        if (!ok) break;
        continue;
      }

      const attempt = await runHandler({
        ...msg,
        channel,
        from: parseAddress(msg.from)!,
        verdict,
      });

      if (attempt.kind === "shutdown") {
        abandoned.add(msg.id);
        holdUntil(attempt.running, async (settled) => {
          // It finished after all: record that, rather than calling it interrupted later.
          if (settled.kind === "done" && (await record(msg.id, doneWrite()))) {
            abandoned.delete(msg.id);
          }
        });
        break;
      }
      if (attempt.kind === "timeout") {
        const error = `Timed out after ${handlerTimeoutMs} ms.`;
        report(new Error(error), { phase: "handle", messageId: msg.id });
        result.failed.push(msg.id);
        await record(msg.id, { status: "failed", error, settledAt: clock.now() });
        holdUntil(attempt.running);
        break;
      }

      let write: Write;
      if (attempt.kind === "done") {
        result.handled.push(msg.id);
        write = doneWrite();
      } else {
        report(attempt.error, { phase: "handle", messageId: msg.id });
        result.failed.push(msg.id);
        write = { status: "failed", error: attempt.error.message, settledAt: clock.now() };
      }
      if (!(await record(msg.id, write))) break; // the store is failing: claim nothing more
    }
    return result;
  }

  function doneWrite(): Write {
    return { status: "handled", settledAt: clock.now() };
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
      stopped = false;
      if (shutdown.signal.aborted) shutdown = new AbortController();
      const safeTick = () => {
        poller.tick().catch((e) => report(e, { phase: "record" }));
      };
      safeTick();
      timer = setInterval(safeTick, intervalMs);
      timer.unref?.();
    },

    async stop(graceMs = DEFAULT_STOP_GRACE_MS) {
      stopped = true;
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
