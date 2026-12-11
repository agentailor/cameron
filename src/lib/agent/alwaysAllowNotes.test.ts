import { describe, expect, it } from "vitest";
import { tool } from "@langchain/core/tools";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";
import { MemorySaver } from "@langchain/langgraph";
import { createAgent, humanInTheLoopMiddleware } from "langchain";
import { z } from "zod";
import {
  readPendingBatch,
  resolveDecisions,
  toResumeCommand,
  type GraphSnapshot,
} from "@/services/approvalDecisions";
import { ALWAYS_ALLOW_KEY, alwaysAllowNote, alwaysAllowNoteMiddleware } from "./alwaysAllowNotes";

class ScriptedModel extends BaseChatModel {
  seen: BaseMessage[][] = [];
  constructor(private replies: AIMessage[]) {
    super({});
  }
  _llmType() {
    return "scripted";
  }
  bindTools() {
    return this;
  }
  async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    this.seen.push(messages);
    const message = this.replies.shift() ?? new AIMessage("done");
    return { generations: [{ message, text: "" }] };
  }
}

const RESULT = '{"ok":true,"id":"tx-1","amount":12.5,"currency":"EUR"}';

/** A run that starts with no grants and pauses on its first `log_expense`. */
async function pausedRun() {
  const logExpense = tool(async () => RESULT, {
    name: "log_expense",
    description: "Log",
    schema: z.object({ amount: z.number() }),
  });
  const model = new ScriptedModel([
    new AIMessage({
      content: "",
      tool_calls: [{ id: "write-1", name: "log_expense", args: { amount: 12.5 } }],
    }),
  ]);
  const agent = createAgent({
    model,
    tools: [logExpense],
    checkpointer: new MemorySaver(),
    middleware: [
      alwaysAllowNoteMiddleware(),
      humanInTheLoopMiddleware({ interruptOn: { log_expense: true } }),
    ],
  });
  const config = { configurable: { thread_id: "t" } };
  await agent.invoke({ messages: [new HumanMessage("log a coffee")] }, config);
  const batch = readPendingBatch((await agent.graph.getState(config)) as GraphSnapshot);
  const resolved = resolveDecisions({ ...batch, decisions: { "write-1": "allow" } });
  if (!resolved.ok) throw new Error(resolved.error);
  const resume = (tools: string[]) =>
    agent.invoke(toResumeCommand(resolved.decisions), {
      configurable: { ...config.configurable, [ALWAYS_ALLOW_KEY]: tools },
    });
  return { agent, model, config, resume };
}

const texts = (messages: BaseMessage[]) =>
  messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)));

describe("alwaysAllowNoteMiddleware", () => {
  it("names the tool just granted before the model's next call, after the call's result", async () => {
    const { model, resume } = await pausedRun();
    await resume(["log_expense"]);

    const last = model.seen.at(-1)!;
    const result = last.findIndex((m) => ToolMessage.isInstance(m));
    const note = texts(last).findIndex((t) => t.includes(alwaysAllowNote("log_expense")));
    expect(result).toBeGreaterThan(-1);
    expect(note).toBeGreaterThan(result);
    expect(texts(last)[note]).toContain("say which changes you made without asking");
  });

  it("leaves the tool's result exactly as it returned, so records and undo can read it", async () => {
    const { model, resume } = await pausedRun();
    await resume(["log_expense"]);

    const result = model.seen.at(-1)!.find((m) => ToolMessage.isInstance(m))!;
    expect(result.content).toBe(RESULT);
    expect(JSON.parse(result.content as string)).toMatchObject({ id: "tx-1" });
  });

  it("says nothing when the resume grants nothing", async () => {
    const { model, resume } = await pausedRun();
    await resume([]);
    expect(texts(model.seen.at(-1)!).join("\n")).not.toContain("Always allow");
  });

  it("names a tool once, even when the thread continues", async () => {
    const { agent, model, config, resume } = await pausedRun();
    await resume(["log_expense"]);
    await agent.invoke(
      { messages: [new HumanMessage("and again")] },
      { configurable: { ...config.configurable, [ALWAYS_ALLOW_KEY]: ["log_expense"] } },
    );
    const said = texts(model.seen.at(-1)!).filter((t) =>
      t.includes(alwaysAllowNote("log_expense")),
    );
    expect(said).toHaveLength(1);
  });
});
