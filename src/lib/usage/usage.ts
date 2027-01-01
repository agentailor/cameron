import type { CallUsage, RecordedUsage, ThreadUsage, TurnUsage, UsageTotals } from "@/types/usage";

/**
 * Reads and adds up what model calls used. Pure, type imports only. See docs/ARCHITECTURE.md,
 * "Tokens and cost".
 */

type MessageLike = {
  id?: string;
  getType?: () => string;
  usage_metadata?: unknown;
  response_metadata?: unknown;
};
type Fields = Record<string, unknown>;

const fields = (v: unknown): Fields => (v && typeof v === "object" ? (v as Fields) : {});
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;

/**
 * OpenRouter's cost for the call, in dollars. Recognized by the shape of its usage object, so a
 * `cost` of unknown unit from another endpoint is never shown as money. With the owner's own
 * provider key (`is_byok`), `cost` is OpenRouter's fee alone and the provider's charge is beside it.
 */
function costOf(usage: Fields): number | null {
  const cost = num(usage.cost);
  if (cost === null || !usage.cost_details || typeof usage.cost_details !== "object") return null;
  if (usage.is_byok !== true) return cost;
  const upstream = num(fields(usage.cost_details).upstream_inference_cost);
  return upstream === null ? null : cost + upstream;
}

/** What one reply used. */
export function usageOfReply(message: MessageLike): CallUsage {
  const meta = fields(message.usage_metadata);
  const raw = fields(fields(message.response_metadata).usage);
  const details = fields(meta.input_token_details);
  const input = num(meta.input_tokens);
  const output = num(meta.output_tokens);
  const total = num(meta.total_tokens);
  const cost = costOf(raw);
  // Some adapters fill in zeros when the provider said nothing.
  if (!input && !output) {
    return { input: null, cacheRead: null, cacheWrite: null, output: null, cost };
  }
  return {
    input,
    cacheRead: num(details.cache_read),
    cacheWrite:
      num(details.cache_creation) ?? num(fields(raw.prompt_tokens_details).cache_write_tokens),
    // Gemini counts its thinking in the total only.
    output: total !== null && input !== null ? Math.max(output ?? 0, total - input) : output,
    cost,
  };
}

const isReply = (m: MessageLike) => m.getType?.() === "ai";
const wasReported = (u: CallUsage) => u.input !== null || u.output !== null;

export function addUp(calls: readonly CallUsage[]): UsageTotals {
  const sum = (key: "input" | "cacheRead" | "output") =>
    calls.reduce((total, call) => total + (call[key] ?? 0), 0);
  const costs = calls.flatMap((c) => (c.cost === null ? [] : [c.cost]));
  return {
    calls: calls.length,
    unreported: calls.filter((c) => !wasReported(c)).length,
    input: sum("input"),
    cached: sum("cacheRead"),
    output: sum("output"),
    cost: costs.length > 0 ? costs.reduce((a, b) => a + b, 0) : null,
    costPartial: costs.length > 0 && costs.length < calls.length,
  };
}

/**
 * What saved replies with no row used: those from before calls were recorded, also in a turn that
 * paused before the upgrade and resumed after it. Older document readings and retries are lost.
 */
function unrecorded(messages: readonly MessageLike[], recorded: readonly RecordedUsage[]) {
  const known = new Set(recorded.map((r) => r.replyId));
  return messages.filter((m) => isReply(m) && !known.has(m.id ?? "")).map(usageOfReply);
}

/** Each of the owner's messages with what came after it, up to the next one. */
function turnsIn(messages: readonly MessageLike[]) {
  const starts = messages.flatMap((m, i) => (m.getType?.() === "human" ? [i] : []));
  return starts.map((start, n) => ({
    messageId: messages[start].id,
    messages: messages.slice(start, starts[n + 1]),
  }));
}

/** A chat's usage, in total and per message the owner sent. */
export function threadUsageOf(
  messages: readonly MessageLike[],
  recorded: readonly RecordedUsage[],
): ThreadUsage {
  const turns = turnsIn(messages).flatMap(({ messageId, messages: turn }): TurnUsage[] => {
    if (!messageId) return [];
    const calls = [
      ...recorded.filter((r) => r.messageId === messageId),
      ...unrecorded(turn, recorded),
    ];
    return calls.length > 0 ? [{ messageId, ...addUp(calls) }] : [];
  });
  // The last reply, reported or not: an earlier one's size would pass for the chat's length now.
  const last = messages.findLast(isReply);
  const size = last && usageOfReply(last);
  return {
    context: size && wasReported(size) ? (size.input ?? 0) + (size.output ?? 0) : null,
    total: addUp([...recorded, ...unrecorded(messages, recorded)]),
    turns,
  };
}

/**
 * A run's usage, or null when nothing is known. A task's thread is its run's alone. An email thread
 * is shared, so only the messages this run is known to have answered are read from it.
 */
export function runUsageOf(
  messages: readonly MessageLike[],
  recorded: readonly RecordedUsage[],
  ownThread: boolean,
): UsageTotals | null {
  const answered = new Set(recorded.map((r) => r.messageId));
  const own = ownThread
    ? messages
    : turnsIn(messages).flatMap((t) => (answered.has(t.messageId ?? "") ? t.messages : []));
  const calls = [...recorded, ...unrecorded(own, recorded)];
  return calls.length > 0 ? addUp(calls) : null;
}

/** The owner's message being answered: the last one in the thread. */
export function turnIdOf(messages: readonly MessageLike[] | undefined): string | null {
  return messages?.findLast((m) => m.getType?.() === "human")?.id ?? null;
}
