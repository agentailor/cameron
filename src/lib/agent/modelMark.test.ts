import { describe, expect, it } from "vitest";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessage, HumanMessage, type BaseMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";
import { MemorySaver } from "@langchain/langgraph";
import { createAgent } from "langchain";
import { invalidToolCallMiddleware } from "./invalidToolCalls";
import { MODEL_MARK_KEY, isNewMark, modelMarkOf, modelNames, modelOfCall } from "./modelMark";
import { modelMarkMiddleware } from "./modelMarkMiddleware";

class Scripted extends BaseChatModel {
  constructor(private replies: AIMessage[]) {
    super({});
  }
  _llmType() {
    return "scripted";
  }
  bindTools() {
    return this;
  }
  async _generate(_messages: BaseMessage[]): Promise<ChatResult> {
    return { generations: [{ message: this.replies.shift()!, text: "" }] };
  }
}

const A = { provider: "anthropic", model: "a" };
const B = { provider: "google", model: "b" };

/** One conversation; each turn is its own agent, as in the app. */
function conversation() {
  const checkpointer = new MemorySaver();
  return async (ref: typeof A, reply: AIMessage) => {
    const agent = createAgent({
      model: new Scripted([reply]),
      tools: [],
      checkpointer,
      middleware: [modelMarkMiddleware(ref), invalidToolCallMiddleware()],
    });
    const state = await agent.invoke(
      { messages: [new HumanMessage("hi")] },
      { configurable: { thread_id: "t" } },
    );
    return state.messages
      .filter((m) => AIMessage.isInstance(m))
      .map((m) => modelMarkOf(m.additional_kwargs));
  };
}

describe("modelMarkMiddleware", () => {
  it("marks a reply only when its model changed", async () => {
    const say = conversation();
    await say(A, new AIMessage("1"));
    await say(A, new AIMessage("2"));
    await say(B, new AIMessage("3"));
    expect(await say(A, new AIMessage("4"))).toEqual([A, null, B, A]);
  });

  it("keeps the provider's name, and marks again when only that moves", async () => {
    const reply = (name?: string) =>
      new AIMessage({ content: "x", response_metadata: name ? { model_name: name } : {} });
    const say = conversation();
    await say(A, reply("a-1"));
    await say(A, reply("a-1"));
    // An adapter that reports nothing isn't a change.
    await say(A, reply());
    expect(await say(A, reply("a-2"))).toEqual([
      { ...A, reported: "a-1" },
      null,
      null,
      { ...A, reported: "a-2" },
    ]);
  });

  it("keeps the reply's other fields", async () => {
    const checkpointer = new MemorySaver();
    const agent = createAgent({
      model: new Scripted([new AIMessage({ content: "x", additional_kwargs: { kept: 1 } })]),
      tools: [],
      checkpointer,
      middleware: [modelMarkMiddleware(A)],
    });
    const { messages } = await agent.invoke(
      { messages: [new HumanMessage("hi")] },
      { configurable: { thread_id: "t" } },
    );
    expect(messages.at(-1)!.additional_kwargs).toEqual({ kept: 1, [MODEL_MARK_KEY]: A });
  });
});

describe("reading marks", () => {
  const ai = (id: string, mark?: object) => ({
    additional_kwargs: mark ? { [MODEL_MARK_KEY]: mark } : {},
    tool_calls: [{ id }],
  });

  it("gives a call the model that asked for it, not a later one", () => {
    const messages = [ai("old"), ai("c1", A), ai("c2"), ai("c3", B)];
    expect(modelOfCall(messages, "c2")).toEqual(A);
    expect(modelOfCall(messages, "c3")).toEqual(B);
  });

  it("knows nothing about a call before the first mark, or one it can't find", () => {
    expect(modelOfCall([ai("old"), ai("c1", A)], "old")).toBeNull();
    expect(modelOfCall([ai("c1", A)], "nope")).toBeNull();
    expect(modelOfCall(undefined, "c1")).toBeNull();
  });

  it("ignores a malformed mark", () => {
    expect(modelMarkOf({ [MODEL_MARK_KEY]: { model: "a" } })).toBeNull();
    expect(modelMarkOf({ [MODEL_MARK_KEY]: "a" })).toBeNull();
    expect(modelMarkOf(undefined)).toBeNull();
  });

  it("names the provider only where two share a model name", () => {
    const direct = { provider: "openai", model: "x" };
    const routed = { provider: "openai-compatible", model: "x" };
    expect(modelNames([direct, routed, A])).toEqual(["openai: x", "openai-compatible: x", "a"]);
    expect(modelNames([direct, A, direct])).toEqual(["x", "a", "x"]);
  });

  it("tells one name on two providers apart", () => {
    expect(isNewMark(A, { provider: "openai", model: "a" })).toBe(true);
  });
});
