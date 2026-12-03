import { describe, expect, it } from "vitest";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";
import { MemorySaver } from "@langchain/langgraph";
import { createAgent, tool } from "langchain";
import { z } from "zod";
import { approvalGateMiddleware } from "./approvalGate";
import { payloadOf, runWritesMiddleware } from "./runWrites";
import { toolFailureMiddleware } from "./toolFailures";
import {
  readPendingBatch,
  resolveDecisions,
  toResumeCommand,
  type GraphSnapshot,
} from "@/services/approvalDecisions";
import type { NewRunWrite } from "@/types/runWrite";

/** The record of a run's writes, through a real agent and the real approval gate. */

class ScriptedModel extends BaseChatModel {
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
    const message = this.replies.shift() ?? new AIMessage("done");
    return { generations: [{ message, text: "" }] };
  }
}

const step = (id: string, name: string, args: Record<string, unknown> = {}) =>
  new AIMessage({ content: "", tool_calls: [{ id, name, args, type: "tool_call" }] });

const fake = (name: string, out: unknown) =>
  tool(async () => (typeof out === "string" ? out : JSON.stringify(out)), {
    name,
    description: `fake ${name}`,
    schema: z.object({}).passthrough(),
  });

const tools = [
  fake("log_expense", { ok: true, id: "txn-1", note: "Coffee", amount: 4.5 }),
  fake("create_category", { ok: true, name: "Fees" }),
  fake("list_categories", { categories: [] }),
  fake("set_config", { ok: false, error: "invalid_value", message: "Not a currency" }),
  // Not built in and not on the ungated allowlist: an MCP tool, as the gate sees it.
  fake("mail_send_message", "sent"),
];

const VERSION = "2026-11-29 10:00:00.000";

function build(replies: AIMessage[], preApproved: string[] = []) {
  const recorded: NewRunWrite[] = [];
  const agent = createAgent({
    model: new ScriptedModel(replies),
    tools,
    checkpointer: new MemorySaver(),
    middleware: [
      runWritesMiddleware({
        runId: "run-1",
        preApproved,
        record: async (w) => recorded.push(w),
        versionsOf: async (ids) => ids.map((id) => ({ id, version: VERSION })),
      }),
      toolFailureMiddleware({ log: () => {} }),
      approvalGateMiddleware({ preApproved }),
    ],
  });
  return { agent, recorded };
}

type Agent = ReturnType<typeof build>["agent"];
const config = (thread: string) => ({ configurable: { thread_id: thread } });

async function decideAll(agent: Agent, thread: string, decision: "allow" | "deny") {
  const batch = readPendingBatch((await agent.graph.getState(config(thread))) as GraphSnapshot);
  const resolved = resolveDecisions({
    ...batch,
    decisions: Object.fromEntries(batch.pausedCalls.map((c) => [c.id, decision])),
  });
  if (!resolved.ok) throw new Error(resolved.error);
  return agent.invoke(toResumeCommand(resolved.decisions), config(thread));
}

describe("runWritesMiddleware", () => {
  it("records a granted built-in write with the row it created, at its version", async () => {
    const { agent, recorded } = build(
      [step("c1", "log_expense", { note: "Coffee" })],
      ["log_expense"],
    );
    await agent.invoke({ messages: [new HumanMessage("log")] }, config("a"));
    expect(recorded).toEqual([
      {
        runId: "run-1",
        toolCallId: "c1",
        tool: "log_expense",
        source: "granted",
        args: { note: "Coffee" },
        result: { ok: true, id: "txn-1", note: "Coffee", amount: 4.5 },
        targets: [{ id: "txn-1", version: VERSION }],
      },
    ]);
  });

  it("records a granted MCP call, with no undo targets", async () => {
    const { agent, recorded } = build(
      [step("m1", "mail_send_message", { to: "x" })],
      ["mail_send_message"],
    );
    await agent.invoke({ messages: [new HumanMessage("send")] }, config("b"));
    expect(recorded).toMatchObject([
      { tool: "mail_send_message", source: "granted", result: "sent", targets: null },
    ]);
  });

  it("records an approved write as approved, and a denied one not at all", async () => {
    const { agent, recorded } = build([step("w1", "create_category", { name: "Fees" })]);
    await agent.invoke({ messages: [new HumanMessage("add")] }, config("c"));
    expect(recorded).toEqual([]); // paused: nothing ran yet
    await decideAll(agent, "c", "allow");
    expect(recorded).toMatchObject([{ tool: "create_category", source: "approved" }]);

    const denied = build([step("w2", "create_category", { name: "Fees" })]);
    await denied.agent.invoke({ messages: [new HumanMessage("add")] }, config("d"));
    await decideAll(denied.agent, "d", "deny");
    expect(denied.recorded).toEqual([]);
  });

  it("an approved MCP call is approved, not granted", async () => {
    const { agent, recorded } = build([step("m2", "mail_send_message")]);
    await agent.invoke({ messages: [new HumanMessage("send")] }, config("h"));
    await decideAll(agent, "h", "allow");
    expect(recorded).toMatchObject([{ tool: "mail_send_message", source: "approved" }]);
  });

  it("a call the owner approved stays approved when its tool was just granted", async () => {
    const recorded: NewRunWrite[] = [];
    const mw = runWritesMiddleware({
      runId: "run-1",
      preApproved: ["mail_send_message"],
      approvedCallIds: ["m3"],
      record: async (w) => recorded.push(w),
      versionsOf: async () => [],
    });
    for (const id of ["m3", "m4"]) {
      await mw.wrapToolCall!(
        { toolCall: { id, name: "mail_send_message", args: {} } } as never,
        async () => new ToolMessage({ content: "sent", tool_call_id: id }),
      );
    }
    expect(recorded.map((w) => [w.toolCallId, w.source])).toEqual([
      ["m3", "approved"],
      ["m4", "granted"],
    ]);
  });

  it("never records a read", async () => {
    const { agent, recorded } = build([step("r1", "list_categories")]);
    await agent.invoke({ messages: [new HumanMessage("list")] }, config("e"));
    expect(recorded).toEqual([]);
  });

  it("records a write that reported a failure, with its result and no targets", async () => {
    const { agent, recorded } = build(
      [step("s1", "set_config", { key: "currency" })],
      ["set_config"],
    );
    await agent.invoke({ messages: [new HumanMessage("set")] }, config("f"));
    expect(recorded).toMatchObject([
      { tool: "set_config", result: { ok: false, error: "invalid_value" }, targets: null },
    ]);
  });

  it("returns the result unchanged when recording fails", async () => {
    const lines: string[] = [];
    const agent = createAgent({
      model: new ScriptedModel([step("c1", "log_expense")]),
      tools,
      checkpointer: new MemorySaver(),
      middleware: [
        runWritesMiddleware({
          runId: "run-1",
          preApproved: ["log_expense"],
          record: async () => {
            throw new Error("db down");
          },
          versionsOf: async () => [],
          log: (line) => lines.push(line),
        }),
        approvalGateMiddleware({ preApproved: ["log_expense"] }),
      ],
    });
    const out = await agent.invoke({ messages: [new HumanMessage("log")] }, config("g"));
    const answer = out.messages.find((m) => ToolMessage.isInstance(m)) as ToolMessage;
    expect(JSON.parse(answer.content as string)).toMatchObject({ ok: true, id: "txn-1" });
    expect(lines[0]).toContain("could not record log_expense");
  });
});

describe("payloadOf", () => {
  it("parses JSON content and keeps plain text", () => {
    const msg = (content: string) => new ToolMessage({ tool_call_id: "x", content });
    expect(payloadOf(msg('{"ok":true}'))).toEqual({ ok: true });
    expect(payloadOf(msg("sent"))).toBe("sent");
    expect(payloadOf({})).toBeNull();
  });
});
