import { createMiddleware } from "langchain";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { getConfig } from "@langchain/langgraph";

/**
 * "Always allow for this task" adds grants in the middle of a run, but the run's framing was
 * written when it started, so the agent must be told. The gate marks the paused message with the
 * tools granted on it (saved with the thread, so later pauses keep it), and each model request
 * gets a note after that step's results. The note itself is never saved. See docs/GRANTS.md.
 */
export const ALWAYS_ALLOW_KEY = "cameron_always_allow";

/** What a resume granted, and the calls it decided: they identify the step that paused. */
export interface AlwaysAllowed {
  tools: readonly string[];
  callIds: readonly string[];
}

const MARK = "cameron_always_allowed";

export const alwaysAllowNote = (tools: readonly string[]) =>
  `[cameron] The owner chose "Always allow" on this task for ${tools.map((t) => `\`${t}\``).join(", ")}. ` +
  "Every later call runs without asking them. In your report, say which changes you made without " +
  "asking.";

function allowedFrom(configurable: unknown): AlwaysAllowed | undefined {
  return (configurable as Record<string, AlwaysAllowed | undefined> | undefined)?.[
    ALWAYS_ALLOW_KEY
  ];
}

function currentAllowed(runtime: unknown): AlwaysAllowed | undefined {
  const fromRuntime = allowedFrom(
    (runtime as { configurable?: unknown } | undefined)?.configurable,
  );
  if (fromRuntime) return fromRuntime;
  try {
    return allowedFrom(getConfig()?.configurable);
  } catch {
    return undefined; // outside a runnable context
  }
}

/** The tools this resume granted on this message's calls; none for any other message. */
export function grantedOnResume(message: AIMessage | undefined, runtime: unknown): string[] {
  const allowed = currentAllowed(runtime);
  const calls = message?.tool_calls ?? [];
  if (!allowed || !calls.some((c) => c.id && allowed.callIds.includes(c.id))) return [];
  return allowed.tools.filter((tool) => calls.some((c) => c.name === tool));
}

/** Records the grant on the gate's own update, so it costs no graph step. */
export function markGranted<T>(update: T, tools: readonly string[]): T {
  const message = (update as { messages?: BaseMessage[] } | undefined)?.messages?.[0];
  if (tools.length > 0 && message) {
    message.additional_kwargs = { ...message.additional_kwargs, [MARK]: [...tools] };
  }
  return update;
}

function withNotes(messages: BaseMessage[]): BaseMessage[] {
  const out: BaseMessage[] = [];
  let granted: string[] = [];
  const flush = () => {
    if (granted.length > 0) out.push(new HumanMessage(alwaysAllowNote(granted)));
    granted = [];
  };
  for (const message of messages) {
    // After every result of the marked step, or the calls and their results would be split.
    if (!ToolMessage.isInstance(message)) flush();
    out.push(message);
    const mark = AIMessage.isInstance(message) ? message.additional_kwargs?.[MARK] : undefined;
    if (Array.isArray(mark)) granted = mark as string[];
  }
  flush();
  return out;
}

export function alwaysAllowNoteMiddleware() {
  return createMiddleware({
    name: "AlwaysAllowNotes",
    // Not `beforeModel`: that adds a graph step per model call, out of AGENT_RECURSION_LIMIT.
    wrapModelCall: (request, handler) =>
      handler({ ...request, messages: withNotes(request.messages) }),
  });
}
