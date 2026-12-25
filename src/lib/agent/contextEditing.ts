import type { BaseLanguageModel } from "@langchain/core/language_models/base";
import { AIMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { ClearToolUsesEdit, countTokensApproximately, createMiddleware } from "langchain";

/** Approximate tokens (chars-based) in the request before old tool results are cleared. */
export const CONTEXT_CLEAR_TRIGGER = 40_000;

/** Most recent tool results always sent in full. */
export const CONTEXT_KEEP_RESULTS = 5;

/** Results the agent keeps acting on: instructions, preferences, validations, the schema. */
export const NEVER_CLEARED_TOOLS = [
  "load_skill",
  "recall",
  "validate_csv_import",
  "validate_transaction_update",
  "validate_transaction_delete",
  "describe_finance_schema",
] as const;

export const CLEARED_PLACEHOLDER =
  "[cleared to save context; call the tool again if you need this result]";

/** What stands in for one cleared result, given the call that produced it. */
export type ClearedHint = (toolName: string, args: Record<string, unknown>) => string;

/** Reword the placeholders of cleared results. `messages` is the request's own copy. */
function applyHint(messages: BaseMessage[], hint: ClearedHint): void {
  const calls = new Map(
    messages
      .filter((m) => AIMessage.isInstance(m))
      .flatMap((m) => (m.tool_calls ?? []).map((c) => [c.id, c] as const)),
  );
  messages.forEach((m, i) => {
    if (!ToolMessage.isInstance(m) || m.content !== CLEARED_PLACEHOLDER) return;
    const call = calls.get(m.tool_call_id);
    messages[i] = new ToolMessage({
      tool_call_id: m.tool_call_id,
      name: m.name,
      content: hint(m.name ?? call?.name ?? "", call?.args ?? {}),
      response_metadata: m.response_metadata,
    });
  });
}

/** Turns clearing on for one agent. No request or setting can: only the eval harness sets it. */
export interface ContextClearing {
  /** Candidate wording for the placeholders, instead of `CLEARED_PLACEHOLDER`. */
  hint?: ClearedHint;
}

/**
 * The agent's clearing middleware: none unless asked for. Off by default because a model that can
 * no longer see a result may invent what it held (docs/MEMORY.md, "Context clearing").
 */
export function contextClearing(opts: ContextClearing | undefined) {
  return opts ? [contextEditingMiddleware({ hint: opts.hint })] : [];
}

/**
 * Clears old tool results from the request sent to the model, never from the thread.
 *
 * Not langchain's `contextEditingMiddleware`: it edits `request.messages`, which is the state
 * array itself, so the clearing was saved into the checkpoint (see docs/MEMORY.md).
 */
export function contextEditingMiddleware(
  opts: { triggerTokens?: number; keepResults?: number; hint?: ClearedHint } = {},
) {
  const edit = new ClearToolUsesEdit({
    trigger: { tokens: opts.triggerTokens ?? CONTEXT_CLEAR_TRIGGER },
    keep: { messages: opts.keepResults ?? CONTEXT_KEEP_RESULTS },
    excludeTools: [...NEVER_CLEARED_TOOLS],
    placeholder: CLEARED_PLACEHOLDER,
  });
  return createMiddleware({
    name: "CameronContextEditing",
    wrapModelCall: async (request, handler) => {
      if (!request.messages?.length) return handler(request);
      const messages = [...request.messages];
      await edit.apply({
        messages,
        // Read only for `fraction` limits, which this middleware doesn't use.
        model: request.model as unknown as BaseLanguageModel,
        countTokens: countTokensApproximately,
      });
      if (opts.hint) applyHint(messages, opts.hint);
      return handler({ ...request, messages });
    },
  });
}
