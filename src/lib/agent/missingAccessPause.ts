import { GraphInterrupt } from "@langchain/langgraph";
import type { MissingAccessEvent } from "@agentailor/mcp-disclosure";
import { MISSING_ACCESS } from "@/lib/tasks/missingAccess";

/** The value of the interrupt a task run's call raises when its server can't be used. */
export type MissingAccessInterrupt = MissingAccessEvent & { type: typeof MISSING_ACCESS };

export const isMissingAccessInterrupt = (value: unknown): value is MissingAccessInterrupt =>
  (value as { type?: unknown } | null)?.type === MISSING_ACCESS;

/**
 * Pauses a task run's call whose server is signed out or gone, before the model sees the error.
 * Thrown, not `interrupt()`: a resume re-runs the call from the start (invoke with no input), so
 * it retries the server and pauses again if still unusable, and it never consumes a resume value
 * a server's own question in the same call would read. See docs/TASKS.md.
 */
export function pauseOnMissingAccess(event: MissingAccessEvent): never {
  const value: MissingAccessInterrupt = { type: MISSING_ACCESS, ...event };
  throw new GraphInterrupt([{ id: `${MISSING_ACCESS}:${event.toolCallId ?? event.tool}`, value }]);
}
