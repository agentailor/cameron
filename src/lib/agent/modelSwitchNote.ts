import { createMiddleware } from "langchain";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import type { ModelMark, ModelRef } from "@/types/model";
import { modelMarkOf, modelNames, sameModel } from "./modelMark";

/**
 * Tells a model that replies in its conversation came from another one, so it checks them instead
 * of trusting them as its own. In each request only, never saved. See docs/ARCHITECTURE.md, "When
 * the model changes".
 */
export function modelSwitchNote(models: readonly ModelRef[]): string {
  const names = modelNames(models).map((name) => `\`${name}\``);
  const from =
    names.length === 1 ? `another model (${names[0]})` : `other models (${names.join(", ")})`;
  return (
    `[cameron] Replies above this point came from ${from}. Before relying on a figure or claim in ` +
    "them, check it against the tool results in this conversation. Look it up again only if those " +
    "results don't settle it, or the user needs it as of now. A different result may mean the data " +
    "has changed since, not that the reply was wrong. Writes that succeeded above were made: never " +
    "repeat one to check it."
  );
}

/**
 * The messages with the note after the last reply of another model and that reply's results. The
 * marks decide the place, so it stays put on every later turn and a prompt cache keeps it.
 */
export function withModelSwitchNote(messages: BaseMessage[], current: ModelRef): BaseMessage[] {
  let mark: ModelMark | null = null;
  let last = -1;
  const others: ModelRef[] = [];
  messages.forEach((message, i) => {
    if (!AIMessage.isInstance(message)) return;
    mark = modelMarkOf(message.additional_kwargs) ?? mark;
    // Replies before the first mark are unknown: nothing is said about them.
    if (!mark || sameModel(mark, current)) return;
    last = i;
    const model = mark;
    if (!others.some((o) => sameModel(o, model))) others.push(model);
  });
  if (last === -1) return messages;
  let at = last + 1;
  // A provider requires a step's calls and their results side by side.
  while (at < messages.length && ToolMessage.isInstance(messages[at])) at++;
  return [
    ...messages.slice(0, at),
    new HumanMessage(modelSwitchNote(others)),
    ...messages.slice(at),
  ];
}

/** Inside `toolFailureMiddleware`, which first answers the calls a cut-off run left open. */
export function modelSwitchNoteMiddleware({ provider, model }: ModelRef) {
  return createMiddleware({
    name: "ModelSwitchNote",
    // Not `beforeModel`: that adds a graph step per model call, out of AGENT_RECURSION_LIMIT.
    wrapModelCall: (request, handler) =>
      handler({ ...request, messages: withModelSwitchNote(request.messages, { provider, model }) }),
  });
}
