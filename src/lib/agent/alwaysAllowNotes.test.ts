import { describe, expect, it } from "vitest";
import { tool } from "@langchain/core/tools";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";
import { Command, MemorySaver, interrupt } from "@langchain/langgraph";
import { createAgent } from "langchain";
import { z } from "zod";
import {
  readPendingBatch,
  resolveDecisions,
  toResumeCommand,
  type GraphSnapshot,
} from "@/services/approvalDecisions";
import { approvalGateMiddleware } from "./approvalGate";
import { ALWAYS_ALLOW_KEY, alwaysAllowNote, alwaysAllowNoteMiddleware } from "./alwaysAllowNotes";
import { AGENT_RECURSION_LIMIT } from "./recursion";

class ScriptedModel extends BaseChatModel {
  seen: BaseMessage[][] = [];
  constructor(private reply: (call: number) => AIMessage) {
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
    return { generations: [{ message: this.reply(this.seen.length), text: "" }] };
  }
}

const RESULT = '{"ok":true,"id":"tx-1","amount":12.5,"currency":"EUR"}';
const NOTE = alwaysAllowNote(["log_expense"]);

const calls = (...named: [id: string, name: string][]) =>
  new AIMessage({ content: "", tool_calls: named.map(([id, name]) => ({ id, name, args: {} })) });
const done = () => new AIMessage("done");

/** A run on one thread whose agent is rebuilt per turn with its grants, as resumeRun.ts does. */
function startRun(replies: AIMessage[]) {
  const ran: string[] = [];
  const fake = (name: string, run: () => string) =>
    tool(
      async () => {
        const result = run();
        ran.push(name);
        return result;
      },
      { name, description: name, schema: z.object({}) },
    );
  const tools = [
    fake("log_expense", () => RESULT),
    fake("create_category", () => "ok"),
    // An MCP tool whose server asks a question mid-call.
    fake("bank_transfer", () => `answered ${interrupt({ type: "mcp_elicitation" })}`),
  ];
  const model = new ScriptedModel((n) => replies[n - 1] ?? done());
  const checkpointer = new MemorySaver();
  const build = (preApproved: string[]) =>
    createAgent({
      model,
      tools,
      checkpointer,
      middleware: [alwaysAllowNoteMiddleware(), approvalGateMiddleware({ preApproved })],
    });
  const thread = { thread_id: "t" };
  const snapshot = async () =>
    (await build([]).graph.getState({ configurable: thread })) as GraphSnapshot;

  return {
    model,
    ran,
    start: () => build([]).invoke({ messages: [new HumanMessage("go")] }, { configurable: thread }),
    async resume(decisions: Record<string, "allow" | "deny">, always: string[] = []) {
      const resolved = resolveDecisions({ ...readPendingBatch(await snapshot()), decisions });
      if (!resolved.ok) throw new Error(resolved.error);
      const callIds = Object.keys(decisions);
      return build(always).invoke(toResumeCommand(resolved.decisions), {
        configurable: {
          ...thread,
          ...(always.length > 0 && { [ALWAYS_ALLOW_KEY]: { tools: always, callIds } }),
        },
      });
    },
    answer: (value: string, grants: string[]) =>
      build(grants).invoke(new Command({ resume: value }), { configurable: thread }),
    pausedCalls: async () => readPendingBatch(await snapshot()).pausedCalls.map((c) => c.id),
    saved: async () => (await snapshot()).values?.messages as unknown as BaseMessage[],
  };
}

const noteAt = (messages: BaseMessage[], note = NOTE) =>
  messages.flatMap((m, i) => (m.content === note ? [i] : []));

describe("always allow, told to the agent", () => {
  it("names the tool right after the approved call's result, which is unchanged", async () => {
    const run = startRun([calls(["w1", "log_expense"])]);
    await run.start();
    await run.resume({ w1: "allow" }, ["log_expense"]);

    const request = run.model.seen.at(-1)!;
    const result = request.findIndex((m) => ToolMessage.isInstance(m));
    expect(request[result].content).toBe(RESULT);
    expect(noteAt(request)).toEqual([result + 1]);
  });

  it("keeps one note, in the same place, while later calls run without asking", async () => {
    const run = startRun([calls(["w1", "log_expense"]), calls(["w2", "log_expense"])]);
    await run.start();
    await run.resume({ w1: "allow" }, ["log_expense"]);

    expect(run.ran).toEqual(["log_expense", "log_expense"]);
    expect(noteAt(run.model.seen[1])).toEqual([3]);
    expect(noteAt(run.model.seen[2])).toEqual([3]);
  });

  it("is never saved in the thread", async () => {
    const run = startRun([calls(["w1", "log_expense"])]);
    await run.start();
    await run.resume({ w1: "allow" }, ["log_expense"]);
    expect((await run.saved()).map((m) => m.getType())).toEqual(["human", "ai", "tool", "ai"]);
  });

  it("says nothing when the resume grants nothing", async () => {
    const run = startRun([calls(["w1", "log_expense"])]);
    await run.start();
    await run.resume({ w1: "allow" });
    expect(run.model.seen.at(-1)!.map((m) => m.getType())).toEqual(["human", "ai", "tool"]);
  });

  it("survives the approved call pausing again on a server's question", async () => {
    const run = startRun([calls(["m1", "bank_transfer"])]);
    await run.start();
    await run.resume({ m1: "allow" }, ["bank_transfer"]);
    expect(run.model.seen).toHaveLength(1);

    await run.answer("yes", ["bank_transfer"]); // this resume carries no grant
    expect(noteAt(run.model.seen.at(-1)!, alwaysAllowNote(["bank_transfer"]))).toHaveLength(1);
  });

  it("costs no graph step, so a run keeps its rounds", async () => {
    const rounds = async (withNotes: boolean) => {
      const gate = approvalGateMiddleware();
      const model = new ScriptedModel((n) => calls([`r${n}`, "run_sql"]));
      const agent = createAgent({
        model,
        tools: [tool(async () => "ok", { name: "run_sql", description: "", schema: z.object({}) })],
        middleware: withNotes ? [alwaysAllowNoteMiddleware(), gate] : [gate],
      }).withConfig({ recursionLimit: AGENT_RECURSION_LIMIT });
      await expect(agent.invoke({ messages: [new HumanMessage("go")] })).rejects.toThrow();
      return model.seen.length;
    };
    expect(await rounds(true)).toBe(await rounds(false));
  });
});

describe("always allow in a step with another gated call", () => {
  const mixed = () => calls(["w1", "log_expense"], ["c1", "create_category"]);

  it("runs both when both are approved, then stops asking for the granted one only", async () => {
    const run = startRun([mixed(), calls(["w2", "log_expense"]), calls(["c2", "create_category"])]);
    await run.start();
    await run.resume({ w1: "allow", c1: "allow" }, ["log_expense"]);

    expect([...run.ran].sort()).toEqual(["create_category", "log_expense", "log_expense"]);
    expect(await run.pausedCalls()).toEqual(["c2"]);
    // Both results first, then the note.
    expect(noteAt(run.model.seen[1])).toEqual([4]);
  });

  it("sends the step back when the other call is denied, and keeps the grant", async () => {
    const run = startRun([mixed(), calls(["w2", "log_expense"])]);
    await run.start();
    await run.resume({ w1: "allow", c1: "deny" }, ["log_expense"]);

    expect(run.ran).toEqual(["log_expense"]); // w2: w1 was held back with the denied call
    expect(noteAt(run.model.seen[1])).toEqual([4]);
  });
});
