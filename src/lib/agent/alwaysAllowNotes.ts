import { createMiddleware } from "langchain";
import { HumanMessage, type BaseMessage } from "@langchain/core/messages";
import { getConfig } from "@langchain/langgraph";

/**
 * "Always allow for this task" adds grants in the middle of a run. The gate knows at once; the
 * agent's framing was written when the run started, so without this it would keep believing
 * every write asks first and report them all as approved. The resume passes the tools just
 * granted under this configurable key, and before the model is next called a short message names
 * them.
 *
 * A message of its own, never text added to a tool result: the write recorder, undo and the
 * failure check parse those results as JSON. It comes before the model's next call, so it
 * follows the answers to the paused calls and the thread's order stays valid; it is saved with
 * the thread, so a later resume still shows it, and each tool is named once.
 */
export const ALWAYS_ALLOW_KEY = "cameron_always_allow_tools";

export const alwaysAllowNote = (tool: string) =>
  `[cameron] The owner chose "Always allow" for \`${tool}\` on this task: from now on it runs ` +
  "without asking. In your report, say which changes you made without asking.";

function toolsFrom(configurable: unknown): readonly string[] {
  const value = (configurable as Record<string, unknown> | undefined)?.[ALWAYS_ALLOW_KEY];
  return Array.isArray(value) ? (value as string[]) : [];
}

function currentTools(runtimeConfigurable: unknown): readonly string[] {
  const fromRuntime = toolsFrom(runtimeConfigurable);
  if (fromRuntime.length > 0) return fromRuntime;
  try {
    return toolsFrom(getConfig()?.configurable);
  } catch {
    return []; // outside a runnable context
  }
}

const textOf = (message: BaseMessage) =>
  typeof message.content === "string" ? message.content : JSON.stringify(message.content);

export function alwaysAllowNoteMiddleware() {
  return createMiddleware({
    name: "AlwaysAllowNotes",
    beforeModel: (state, runtime) => {
      const tools = currentTools((runtime as { configurable?: unknown } | undefined)?.configurable);
      if (tools.length === 0) return undefined;
      const said = (state.messages as BaseMessage[]).map(textOf);
      const notes = tools
        .map(alwaysAllowNote)
        .filter((note) => !said.some((text) => text.includes(note)));
      if (notes.length === 0) return undefined;
      return { messages: [new HumanMessage(notes.join("\n\n"))] };
    },
  });
}
