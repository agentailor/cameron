import type { CallUsage, ThreadUsage, TurnUsage, UsageTotals } from "@/types/usage";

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

/** What a thread's saved replies used. Misses document readings and retried steps. */
export function usageOfMessages(messages: readonly MessageLike[]): CallUsage[] {
  return messages.filter((m) => m.getType?.() === "ai").map(usageOfReply);
}

/**
 * A chat's usage, per message the owner sent. A turn from before calls were recorded is read from
 * its saved replies instead.
 */
export function threadUsageOf(
  messages: readonly MessageLike[],
  recorded: readonly (CallUsage & { messageId: string | null })[],
): ThreadUsage {
  const byTurn = new Map<string, CallUsage[]>();
  for (const call of recorded) {
    const key = call.messageId ?? "";
    byTurn.set(key, [...(byTurn.get(key) ?? []), call]);
  }

  const turns: TurnUsage[] = [];
  const all: CallUsage[] = [...recorded];
  const starts = messages.flatMap((m, i) => (m.getType?.() === "human" ? [i] : []));
  starts.forEach((start, n) => {
    const messageId = messages[start].id;
    if (!messageId) return;
    let calls = byTurn.get(messageId);
    if (!calls) {
      calls = usageOfMessages(messages.slice(start, starts[n + 1]));
      all.push(...calls);
    }
    if (calls.length > 0) turns.push({ messageId, ...addUp(calls) });
  });

  const last = usageOfMessages(messages).findLast(wasReported);
  return {
    context: last ? (last.input ?? 0) + (last.output ?? 0) : null,
    total: addUp(all),
    turns,
  };
}

/** The owner's message being answered: the last one in the thread. */
export function turnIdOf(messages: readonly MessageLike[] | undefined): string | null {
  return messages?.findLast((m) => m.getType?.() === "human")?.id ?? null;
}
