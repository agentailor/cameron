import { AIMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { failureOf } from "@/lib/tasks/writes";

/**
 * An approved write runs once. A run that stops after a write but before its step is saved resumes
 * from before it, and would write again: the record of the first time answers instead. See
 * docs/TASKS.md, "A write runs once".
 */

/**
 * The call's key among its thread's records, or null when it can't be told apart. Its id, unless
 * the provider reuses ids: then which use of the id it is, so a new call never passes for an old
 * one. The saved messages decide, so a replay gets the key of the first time.
 */
export function writeKeyOf(
  id: string | undefined,
  messages: readonly BaseMessage[] | undefined,
): string | null {
  if (!id) return null;
  const uses = (messages ?? [])
    .filter((m) => AIMessage.isInstance(m))
    .map((m) => (m.tool_calls ?? []).filter((c) => c.id === id).length)
    .filter((count) => count > 0);
  // Unknown, or two calls of one step sharing an id.
  if (uses.length === 0 || uses[uses.length - 1] > 1) return null;
  return uses.length === 1 ? id : `${id}#${uses.length}`;
}

/** The recorded result, as the model would have seen it the first time. */
export function recordedAnswer(
  call: { id?: string; name: string },
  recorded: { result: unknown },
): ToolMessage {
  const { result } = recorded;
  const content =
    result === null || result === undefined
      ? JSON.stringify({ ok: true, message: "This call already ran; it was not run again." })
      : typeof result === "string"
        ? result
        : JSON.stringify(result);
  return new ToolMessage({
    tool_call_id: call.id ?? "",
    name: call.name,
    content,
    status: failureOf(result) === null ? "success" : "error",
  });
}

/** For a write the owner undid since, replayed without a new approval: their undo stands. */
export function undoneAnswer(call: { id?: string; name: string }): ToolMessage {
  return new ToolMessage({
    tool_call_id: call.id ?? "",
    name: call.name,
    status: "error",
    content: JSON.stringify({
      ok: false,
      error: "undone_by_owner",
      message:
        "This call ran, and the owner then undid it, so it is not in effect. It was not run " +
        "again. Don't report it as done, and don't repeat it unless they ask.",
    }),
  });
}

/** For a call whose record couldn't be looked up: writing blind could write twice. */
export function uncheckedAnswer(call: { id?: string; name: string }): ToolMessage {
  return new ToolMessage({
    tool_call_id: call.id ?? "",
    name: call.name,
    status: "error",
    content: JSON.stringify({
      ok: false,
      error: "write_not_checked",
      message:
        "Not run: Cameron couldn't check whether this call already ran. Look at what is there " +
        "before asking for it again.",
    }),
  });
}
