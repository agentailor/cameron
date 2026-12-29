import { describe, expect, it } from "vitest";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";
import { MemorySaver } from "@langchain/langgraph";
import { createAgent, tool } from "langchain";
import { z } from "zod";
import { approvalGateMiddleware } from "./approvalGate";
import { payloadOf, snapshotOf, writeRecorderMiddleware } from "./writeRecorder";
import { writeKeyOf } from "./writeGuard";
import { MODEL_MARK_KEY } from "./modelMark";
import { toolFailureMiddleware } from "./toolFailures";
import {
  readPendingBatch,
  resolveDecisions,
  toResumeCommand,
  type GraphSnapshot,
} from "@/services/approvalDecisions";
import type {
  MemorySnapshot,
  NewWriteRecord,
  RecordedCall,
  WriteOrigin,
} from "@/types/writeRecord";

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
  fake("remember", { ok: true, replaced: false, memory: { id: "m-new", title: "Costco" } }),
  fake("forget", {
    ok: true,
    forgotten: [{ id: "m1", title: "Rent is paid on the 5th" }],
    missing: ["nope"],
  }),
];

const MEMORY: MemorySnapshot = {
  id: "m1",
  title: "Rent is paid on the 5th",
  content: "Treat the 5th as rent day.",
  sourceThreadId: "t0",
  createdAt: "2026-11-01T09:00:00.000Z",
  updatedAt: "2026-11-02T09:00:00.000Z",
};
const STORED: MemorySnapshot[] = [
  MEMORY,
  { ...MEMORY, id: "m-new", title: "Costco", updatedAt: "2026-12-01T10:00:00.000Z" },
];

const VERSION = "2026-11-29 10:00:00.000";

const base = {
  origin: "task" as WriteOrigin,
  runId: "run-1" as string | null,
  recorded: async (): Promise<RecordedCall | null> => null,
  release: async () => {},
  memoriesOf: async (ids: string[]) => STORED.filter((m) => ids.includes(m.id)),
};

function build(
  replies: AIMessage[],
  preApproved: string[] = [],
  over: { origin?: WriteOrigin; runId?: string | null } = {},
) {
  const recorded: NewWriteRecord[] = [];
  const agent = createAgent({
    model: new ScriptedModel(replies),
    tools,
    checkpointer: new MemorySaver(),
    middleware: [
      writeRecorderMiddleware({
        ...base,
        ...over,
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

describe("writeRecorderMiddleware", () => {
  it("records a granted built-in write with the row it created, at its version", async () => {
    const { agent, recorded } = build(
      [step("c1", "log_expense", { note: "Coffee" })],
      ["log_expense"],
    );
    await agent.invoke({ messages: [new HumanMessage("log")] }, config("a"));
    expect(recorded).toEqual([
      {
        origin: "task",
        runId: "run-1",
        threadId: "a",
        toolCallId: "c1",
        tool: "log_expense",
        allowance: "granted",
        args: { note: "Coffee" },
        result: { ok: true, id: "txn-1", note: "Coffee", amount: 4.5 },
        targets: [{ id: "txn-1", version: VERSION }],
        before: null,
        model: null,
      },
    ]);
  });

  it("records the model that asked, even when another one is running by the approval", async () => {
    const asked = step("w9", "create_category", { name: "Fees" });
    asked.additional_kwargs = { [MODEL_MARK_KEY]: { provider: "anthropic", model: "a" } };
    const later = new AIMessage({
      content: "done",
      additional_kwargs: { [MODEL_MARK_KEY]: { provider: "google", model: "b" } },
    });
    const { agent, recorded } = build([asked, later]);
    await agent.invoke({ messages: [new HumanMessage("add")] }, config("m"));
    await decideAll(agent, "m", "allow");
    expect(recorded).toMatchObject([{ model: { provider: "anthropic", model: "a" } }]);
  });

  it("records a granted MCP call, with no undo targets", async () => {
    const { agent, recorded } = build(
      [step("m1", "mail_send_message", { to: "x" })],
      ["mail_send_message"],
    );
    await agent.invoke({ messages: [new HumanMessage("send")] }, config("b"));
    expect(recorded).toMatchObject([
      { tool: "mail_send_message", allowance: "granted", result: "sent", targets: null },
    ]);
  });

  it("records an approved write as approved, and a denied one not at all", async () => {
    const { agent, recorded } = build([step("w1", "create_category", { name: "Fees" })]);
    await agent.invoke({ messages: [new HumanMessage("add")] }, config("c"));
    expect(recorded).toEqual([]); // paused: nothing ran yet
    await decideAll(agent, "c", "allow");
    expect(recorded).toMatchObject([{ tool: "create_category", allowance: "approved" }]);

    const denied = build([step("w2", "create_category", { name: "Fees" })]);
    await denied.agent.invoke({ messages: [new HumanMessage("add")] }, config("d"));
    await decideAll(denied.agent, "d", "deny");
    expect(denied.recorded).toEqual([]);
  });

  it("an approved MCP call is approved, not granted", async () => {
    const { agent, recorded } = build([step("m2", "mail_send_message")]);
    await agent.invoke({ messages: [new HumanMessage("send")] }, config("h"));
    await decideAll(agent, "h", "allow");
    expect(recorded).toMatchObject([{ tool: "mail_send_message", allowance: "approved" }]);
  });

  it("a call the owner approved stays approved when its tool was just granted", async () => {
    const recorded: NewWriteRecord[] = [];
    const mw = writeRecorderMiddleware({
      ...base,
      preApproved: ["mail_send_message"],
      approvedCallIds: ["m3"],
      record: async (w) => recorded.push(w),
      versionsOf: async () => [],
    });
    for (const id of ["m3", "m4"]) {
      await mw.wrapToolCall!(
        {
          toolCall: { id, name: "mail_send_message", args: {} },
          state: { messages: [step(id, "mail_send_message")] },
        } as never,
        async () => new ToolMessage({ content: "sent", tool_call_id: id }),
      );
    }
    expect(recorded.map((w) => [w.toolCallId, w.allowance])).toEqual([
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
        writeRecorderMiddleware({
          ...base,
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

describe("one record for every source", () => {
  it("records a chat write as approved, with its thread and no run", async () => {
    const { agent, recorded } = build([step("c1", "create_category", { name: "Fees" })], [], {
      origin: "chat",
      runId: null,
    });
    await agent.invoke({ messages: [new HumanMessage("add")] }, config("chat-1"));
    await decideAll(agent, "chat-1", "allow");
    expect(recorded).toMatchObject([
      { origin: "chat", runId: null, threadId: "chat-1", allowance: "approved" },
    ]);
  });

  it("records an email run's granted write under the email origin", async () => {
    const { agent, recorded } = build(
      [step("c2", "log_expense", { note: "Taxi" })],
      ["log_expense"],
      { origin: "email", runId: "run-9" },
    );
    await agent.invoke({ messages: [new HumanMessage("log")] }, config("mail-1"));
    expect(recorded).toMatchObject([
      { origin: "email", runId: "run-9", threadId: "mail-1", allowance: "granted" },
    ]);
  });

  it("a chat log_expense is undoable: its row is recorded at its version", async () => {
    const { agent, recorded } = build([step("c3", "log_expense", { note: "Coffee" })], [], {
      origin: "chat",
      runId: null,
    });
    await agent.invoke({ messages: [new HumanMessage("log")] }, config("chat-2"));
    await decideAll(agent, "chat-2", "allow");
    expect(recorded[0].targets).toEqual([{ id: "txn-1", version: VERSION }]);
  });
});

describe("memory writes", () => {
  it("records a forget with the memory as it was, whatever the origin, without asking", async () => {
    const { agent, recorded } = build([step("f1", "forget", { ids: ["m1", "nope"] })], [], {
      origin: "chat",
      runId: null,
    });
    await agent.invoke({ messages: [new HumanMessage("forget")] }, config("chat-3"));
    expect(recorded).toEqual([
      {
        origin: "chat",
        runId: null,
        threadId: "chat-3",
        toolCallId: "f1",
        tool: "forget",
        allowance: "ungated",
        args: { ids: ["m1", "nope"] },
        result: {
          ok: true,
          forgotten: [{ id: "m1", title: "Rent is paid on the 5th" }],
          missing: ["nope"],
        },
        targets: null,
        before: { memories: [MEMORY] },
        model: null,
      },
    ]);
  });

  it("records a new remember at the version it was saved", async () => {
    const { agent, recorded } = build([step("r1", "remember", { title: "Costco" })]);
    await agent.invoke({ messages: [new HumanMessage("remember")] }, config("run-t"));
    expect(recorded).toMatchObject([
      {
        tool: "remember",
        allowance: "ungated",
        targets: [{ id: "m-new", version: "2026-12-01T10:00:00.000Z" }],
        before: null,
      },
    ]);
  });

  it("records what a remember replaced", async () => {
    const replacing = createAgent({
      model: new ScriptedModel([step("r2", "remember", { title: "Rent", replaces: "m1" })]),
      tools: [fake("remember", { ok: true, replaced: true, memory: { id: "m1", title: "Rent" } })],
      checkpointer: new MemorySaver(),
      middleware: [
        writeRecorderMiddleware({
          ...base,
          preApproved: [],
          record: async (w) => void recorded.push(w),
          versionsOf: async () => [],
        }),
      ],
    });
    const recorded: NewWriteRecord[] = [];
    await replacing.invoke({ messages: [new HumanMessage("remember")] }, config("rep"));
    expect(recorded).toMatchObject([{ targets: null, before: { memories: [MEMORY] } }]);
  });

  it("records nothing for a call that failed or wrote nothing", async () => {
    const outcomes = [
      { ok: false, error: "duplicate_title", existing: {} },
      { ok: false, error: "not_found", missing: ["x"] },
      { ok: false, error: "memory_full" },
      { ok: false, error: "invalid_input" },
    ];
    for (const out of outcomes) {
      const recorded: NewWriteRecord[] = [];
      const agent = createAgent({
        model: new ScriptedModel([step("x1", "remember"), step("x2", "forget")]),
        tools: [fake("remember", out), fake("forget", out)],
        checkpointer: new MemorySaver(),
        middleware: [
          writeRecorderMiddleware({
            ...base,
            preApproved: [],
            record: async (w) => void recorded.push(w),
            versionsOf: async () => [],
          }),
        ],
      });
      await agent.invoke({ messages: [new HumanMessage("go")] }, config(`fail-${out.error}`));
      expect(recorded, out.error).toEqual([]);
    }
  });

  it("still records the write when the snapshot can't be read, with nothing to restore", async () => {
    const recorded: NewWriteRecord[] = [];
    const lines: string[] = [];
    const agent = createAgent({
      model: new ScriptedModel([step("f2", "forget", { ids: ["m1"] })]),
      tools,
      checkpointer: new MemorySaver(),
      middleware: [
        writeRecorderMiddleware({
          ...base,
          preApproved: [],
          memoriesOf: async () => {
            throw new Error("db down");
          },
          record: async (w) => void recorded.push(w),
          versionsOf: async () => [],
          log: (l) => lines.push(l),
        }),
      ],
    });
    await agent.invoke({ messages: [new HumanMessage("forget")] }, config("snap"));
    expect(recorded).toMatchObject([{ tool: "forget", before: null }]);
    expect(lines[0]).toContain("could not read the memories");
  });
});

describe("snapshotOf", () => {
  it("keeps what a restore needs, dates as ISO", () => {
    expect(
      snapshotOf({
        id: "m1",
        title: "T",
        content: "C",
        sourceThreadId: null,
        createdAt: new Date("2026-11-01T09:00:00Z"),
        updatedAt: new Date("2026-11-02T09:00:00Z"),
      }),
    ).toEqual({
      id: "m1",
      title: "T",
      content: "C",
      sourceThreadId: null,
      createdAt: "2026-11-01T09:00:00.000Z",
      updatedAt: "2026-11-02T09:00:00.000Z",
    });
  });
});

describe("a write runs once", () => {
  const ai = (...ids: string[]) =>
    new AIMessage({
      content: "",
      tool_calls: ids.map((id) => ({ id, name: "log_expense", args: {}, type: "tool_call" })),
    });

  /** An agent whose write counts its runs, recording like the app: one record per call. */
  function counting(
    replies: AIMessage[],
    over: { failLookup?: boolean; approvedCallIds?: string[] } = {},
  ) {
    let ran = 0;
    const logs: string[] = [];
    const records = new Map<string, NewWriteRecord>();
    const undone = new Set<string>();
    const agent = createAgent({
      model: new ScriptedModel(replies),
      tools: [
        tool(async () => JSON.stringify({ ok: true, id: `txn-${++ran}` }), {
          name: "log_expense",
          description: "log",
          schema: z.object({}).passthrough(),
        }),
      ],
      checkpointer: new MemorySaver(),
      middleware: [
        writeRecorderMiddleware({
          ...base,
          preApproved: [],
          record: async (w) => records.set(`${w.threadId}:${w.toolCallId}`, w),
          recorded: async (threadId, key) => {
            if (over.failLookup) throw new Error("db down");
            const id = `${threadId}:${key}`;
            const found = records.get(id);
            return found ? { id, result: found.result, undone: undone.has(id) } : null;
          },
          release: async (id) => {
            undone.delete(id);
            records.delete(id);
          },
          approvedCallIds: over.approvedCallIds,
          versionsOf: async () => [],
          log: (line) => logs.push(line),
        }),
        toolFailureMiddleware({ log: () => {} }),
        approvalGateMiddleware({ preApproved: [] }),
      ],
    });
    return { agent, ran: () => ran, records, undone, logs };
  }
  const resultsOf = (state: { messages: BaseMessage[] }) =>
    state.messages
      .filter((m) => ToolMessage.isInstance(m))
      .map((m) => JSON.parse(String(m.content)));

  it("answers a replayed approval from the record instead of writing again", async () => {
    const { agent, ran, records, logs } = counting([ai("c1")]);
    await agent.invoke({ messages: [new HumanMessage("log")] }, config("r"));
    const paused = await agent.graph.getState(config("r"));
    await decideAll(agent as never, "r", "allow");
    expect(ran()).toBe(1);

    // The run died before its step was saved: the thread is still at the pause.
    const again = await agent.invoke(
      toResumeCommand([{ type: "approve" }]),
      paused.config as never,
    );
    expect(ran()).toBe(1);
    expect(resultsOf(again)).toEqual([{ ok: true, id: "txn-1" }]);
    expect(records.size).toBe(1);
    expect(logs.join()).toContain("not run again");
  });

  /** A write that ran, was undone by the owner, and is replayed from the pause before it. */
  async function replayUndone(over: { approvedCallIds?: string[] }) {
    const run = counting([ai("c1")], over);
    await run.agent.invoke({ messages: [new HumanMessage("log")] }, config("u"));
    const paused = await run.agent.graph.getState(config("u"));
    await decideAll(run.agent as never, "u", "allow");
    run.undone.add("u:c1");
    const again = await run.agent.invoke(
      toResumeCommand([{ type: "approve" }]),
      paused.config as never,
    );
    return { ...run, results: resultsOf(again) };
  }

  it("writes again when the owner undid it and approves the card again", async () => {
    const { ran, results, records, undone } = await replayUndone({ approvedCallIds: ["c1"] });
    expect(ran()).toBe(2);
    expect(results).toEqual([{ ok: true, id: "txn-2" }]);
    expect(records.get("u:c1")?.result).toEqual({ ok: true, id: "txn-2" });
    expect(undone.size).toBe(0);
  });

  it("leaves an undo alone when the run replays by itself, and doesn't call it done", async () => {
    const { ran, results } = await replayUndone({});
    expect(ran()).toBe(1);
    expect(results).toMatchObject([{ ok: false, error: "undone_by_owner" }]);
  });

  it("runs a new call whose id the provider used before in this thread", async () => {
    const { agent, ran, records } = counting([ai("call_0"), new AIMessage("ok"), ai("call_0")]);
    for (const text of ["one", "two"]) {
      await agent.invoke({ messages: [new HumanMessage(text)] }, config("reused"));
      await decideAll(agent as never, "reused", "allow");
    }
    expect(ran()).toBe(2);
    expect([...records.keys()]).toEqual(["reused:call_0", "reused:call_0#2"]);
  });

  it("writes nothing when it can't tell whether the call already ran", async () => {
    const { agent, ran } = counting([ai("c1")], { failLookup: true });
    await agent.invoke({ messages: [new HumanMessage("log")] }, config("down"));
    const state = await decideAll(agent as never, "down", "allow");
    expect(ran()).toBe(0);
    expect(resultsOf(state as never)).toMatchObject([{ ok: false, error: "write_not_checked" }]);
  });

  it("has no key for a call it can't tell apart", () => {
    expect(writeKeyOf(undefined, [ai("c1")])).toBeNull();
    expect(writeKeyOf("c1", [])).toBeNull();
    expect(writeKeyOf("c1", [ai("c1", "c1")])).toBeNull();
    expect(writeKeyOf("c1", [ai("c1"), ai("c2")])).toBe("c1");
  });
});
