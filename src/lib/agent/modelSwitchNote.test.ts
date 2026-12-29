import { describe, expect, it } from "vitest";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";
import { MemorySaver } from "@langchain/langgraph";
import { createAgent } from "langchain";
import type { ModelRef } from "@/types/model";
import { MODEL_MARK_KEY } from "./modelMark";
import { modelMarkMiddleware } from "./modelMarkMiddleware";
import { modelSwitchNote, modelSwitchNoteMiddleware, withModelSwitchNote } from "./modelSwitchNote";
import { toolFailureMiddleware } from "./toolFailures";

const A = { provider: "anthropic", model: "a" };
const B = { provider: "google", model: "b" };
const C = { provider: "openai", model: "c" };

const user = (text: string) => new HumanMessage(text);
const ai = (text: string, model?: ModelRef, callId?: string) =>
  new AIMessage({
    content: text,
    additional_kwargs: model ? { [MODEL_MARK_KEY]: model } : {},
    tool_calls: callId ? [{ id: callId, name: "run_sql", args: {} }] : [],
  });
const result = (id: string) =>
  new ToolMessage({ content: "{}", tool_call_id: id, name: "run_sql" });

const texts = (messages: BaseMessage[]) => messages.map((m) => m.content);
const NOTE = modelSwitchNote([A]);

describe("withModelSwitchNote", () => {
  it("adds nothing when every known reply is the current model's", () => {
    const messages = [user("1"), ai("old"), user("2"), ai("mine", A), user("3"), ai("mine too")];
    expect(withModelSwitchNote(messages, A)).toBe(messages);
    expect(withModelSwitchNote([user("1")], A)).toHaveLength(1);
  });

  it("goes after the other model's last reply, marked or not, before the owner's message", () => {
    const messages = [user("1"), ai("x", A), user("2"), ai("y"), user("3")];
    expect(texts(withModelSwitchNote(messages, B))).toEqual(["1", "x", "2", "y", NOTE, "3"]);
  });

  it("goes after the results of a step the other model asked for", () => {
    const messages = [user("1"), ai("", A, "c1"), result("c1")];
    expect(texts(withModelSwitchNote(messages, B))).toEqual(["1", "", "{}", NOTE]);
  });

  it("stays where it is as the conversation goes on", () => {
    const messages = [user("1"), ai("x", A), user("2"), ai("y", B), user("3")];
    const now = withModelSwitchNote(messages.slice(0, 3), B);
    expect(texts(withModelSwitchNote(messages, B)).slice(0, now.length)).toEqual(texts(now));
  });

  it("is said once, naming every other model, when the model came back", () => {
    const messages = [ai("x", A), ai("y", B), ai("z", C), ai("back", A), ai("w", B), user("1")];
    expect(texts(withModelSwitchNote(messages, A))).toEqual([
      "x",
      "y",
      "z",
      "back",
      "w",
      modelSwitchNote([B, C]),
      "1",
    ]);
    expect(modelSwitchNote([B, C])).toContain("other models (`b`, `c`)");
  });

  it("ignores a change in the provider's own name for the same model", () => {
    const messages = [ai("x", { ...A, reported: "a-1" } as ModelRef), user("1")];
    expect(withModelSwitchNote(messages, A)).toBe(messages);
  });
});

describe("modelSwitchNoteMiddleware", () => {
  class Recording extends BaseChatModel {
    seen: BaseMessage[] = [];
    _llmType() {
      return "recording";
    }
    bindTools() {
      return this;
    }
    async _generate(messages: BaseMessage[]): Promise<ChatResult> {
      this.seen = messages;
      return { generations: [{ message: new AIMessage("ok"), text: "" }] };
    }
  }

  it("tells the new model and saves nothing, after an unfinished call's stand-in", async () => {
    const checkpointer = new MemorySaver();
    const config = { configurable: { thread_id: "t" } };
    const turn = async (ref: ModelRef, messages: BaseMessage[]) => {
      const model = new Recording({});
      const agent = createAgent({
        model,
        tools: [],
        checkpointer,
        middleware: [
          modelMarkMiddleware(ref),
          toolFailureMiddleware(),
          modelSwitchNoteMiddleware(ref),
        ],
      });
      const state = await agent.invoke({ messages }, config);
      return { seen: texts(model.seen), saved: texts(state.messages) };
    };
    await turn(A, [user("1")]);
    // A call the other model made whose run was cut off.
    const { seen, saved } = await turn(B, [ai("", A, "c1"), user("2")]);
    expect(seen.slice(0, 3)).toEqual(["1", "ok", ""]);
    expect(seen[3]).toContain("not_finished");
    expect(seen.slice(4)).toEqual([NOTE, "2"]);
    expect(saved).toEqual(["1", "ok", "", "2", "ok"]);
    // The next turn on the same model still carries it, in the same place.
    expect((await turn(B, [user("3")])).seen.indexOf(NOTE)).toBe(4);
  });
});
