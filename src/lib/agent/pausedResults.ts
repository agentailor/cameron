import { ToolMessage } from "@langchain/core/messages";

/**
 * When a step pauses on a question, the step's other calls have finished: their results wait beside
 * the checkpoint as pending writes. An answer picks them up; a new message would drop them, and a
 * write that happened would read as one that may not have. So a message brings them along.
 */
export interface PausedResult {
  message: ToolMessage;
  /** The call wrote nothing but its result (`load_tools` also writes state, which is dropped). */
  complete: boolean;
}

/** `[taskId, channel, value]`, as the checkpointer stores them. */
type PendingWrite = readonly [string, string, unknown];

const isBookkeeping = (channel: string) =>
  channel === "messages" || channel.startsWith("__") || channel.startsWith("branch:");

export function pausedResultsOf(writes: readonly PendingWrite[]): PausedResult[] {
  if (!writes.some(([, channel]) => channel === "__interrupt__")) return [];
  const wroteState = new Set(writes.filter(([, c]) => !isBookkeeping(c)).map(([task]) => task));
  return writes
    .filter(([, channel]) => channel === "messages")
    .flatMap(([task, , value]) =>
      (Array.isArray(value) ? value : [value])
        .filter((m): m is ToolMessage => ToolMessage.isInstance(m))
        .map((message) => ({ message, complete: !wroteState.has(task) })),
    );
}
