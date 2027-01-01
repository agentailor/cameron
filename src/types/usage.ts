/** What model calls used, as the provider reported it. Types only, so client components can use it. */

/** One model call. A null is "not reported", never zero. */
export interface CallUsage {
  /** Everything sent, cached tokens included. */
  input: number | null;
  /** The part of `input` the provider read from its cache. */
  cacheRead: number | null;
  /** The part of `input` the provider wrote to its cache. */
  cacheWrite: number | null;
  output: number | null;
  /** US dollars. Only from a provider that reports it: Cameron has no price list. */
  cost: number | null;
}

/** A recorded call, with what places it in its conversation. */
export interface RecordedUsage extends CallUsage {
  /** The owner's message it helped answer. */
  messageId: string | null;
  /** The reply's own id, which a saved reply shares. */
  replyId: string | null;
}

export type UsageOrigin = "chat" | "task" | "email" | "system";
/** `agent`: the agent's own step. `reader`: read_document. `summary`: a connected server's line. */
export type UsagePurpose = "agent" | "reader" | "summary";

/** Several calls added up. */
export interface UsageTotals {
  calls: number;
  /** Calls whose provider reported no tokens: the token figures leave them out. */
  unreported: number;
  input: number;
  cached: number;
  output: number;
  /** Null when no call reported a cost. */
  cost: number | null;
  /** Some calls reported a cost and some didn't, so `cost` is a minimum. */
  costPartial: boolean;
}

/** What answering one of the owner's messages used. */
export interface TurnUsage extends UsageTotals {
  messageId: string;
}

export interface ThreadUsage {
  /** Size of the conversation at the last reply, in tokens; null when not reported. */
  context: number | null;
  total: UsageTotals;
  turns: TurnUsage[];
}
