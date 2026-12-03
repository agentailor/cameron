import { createMiddleware } from "langchain";
import { ToolMessage } from "@langchain/core/messages";
import { pausesFor, requiresApproval } from "./gatedTools";
import { undoFor } from "@/lib/tasks/undo";
import type { NewRunWrite, UndoTarget } from "@/types/runWrite";

export interface RunWritesOptions {
  runId: string;
  /** The run's grants, the same list the approval gate gets. */
  preApproved: readonly string[];
  /** Calls the owner approved in this turn: approved, even if their tool is now granted. */
  approvedCallIds?: readonly string[];
  record(write: NewRunWrite): Promise<unknown>;
  /** The rows' current versions; missing ids are absent. */
  versionsOf(ids: string[]): Promise<UndoTarget[]>;
  log?: (line: string) => void;
}

/** The result as the model saw it: parsed JSON, else the text; null for a non-message result. */
export function payloadOf(result: unknown): unknown {
  if (!ToolMessage.isInstance(result)) return null;
  const content = result.content;
  if (typeof content !== "string") return content;
  try {
    return JSON.parse(content);
  } catch {
    return content;
  }
}

/**
 * Records every gated call a task run made once it returns: granted (ran without asking) or
 * approved (the owner said yes). Installed outermost, so it sees the result the model sees. A
 * failure to record is logged, never thrown: the write already happened, and failing the run
 * would retry it. See docs/TASKS.md.
 */
export function runWritesMiddleware(options: RunWritesOptions) {
  const preApproved: ReadonlySet<string> = new Set(options.preApproved);
  const approvedNow: ReadonlySet<string> = new Set(options.approvedCallIds ?? []);
  const log = options.log ?? ((line: string) => console.error(line));
  return createMiddleware({
    name: "RunWrites",
    wrapToolCall: async (request, handler) => {
      const result = await handler(request);
      const { name, id, args } = request.toolCall;
      if (!requiresApproval(name)) return result;
      try {
        const payload = payloadOf(result);
        const ids = undoFor(name)?.createdTransactions(payload) ?? [];
        const targets = ids.length > 0 ? await options.versionsOf(ids) : null;
        await options.record({
          runId: options.runId,
          toolCallId: id ?? "",
          tool: name,
          source:
            approvedNow.has(id ?? "") || pausesFor(name, preApproved) ? "approved" : "granted",
          args: args ?? {},
          result: payload,
          targets: targets && targets.length > 0 ? targets : null,
        });
      } catch (error) {
        log(`[tasks] could not record ${name} for run ${options.runId}: ${String(error)}`);
      }
      return result;
    },
  });
}
