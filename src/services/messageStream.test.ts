import { describe, expect, it, vi } from "vitest";
import { ToolMessage } from "@langchain/core/messages";
import { streamMessages, type AgentRun, type PendingAsks } from "./messageStream";
import type { AIMessageData, MessageResponse, ToolCall } from "@/types/message";
import type { PendingElicitation } from "@/lib/mcp/elicitation";

/**
 * Contract tests for the SSE chunk ordering. See docs/TESTING.md.
 *
 * Two things are asserted here because nothing else can observe them: a tool result must be
 * emitted when it RESOLVES, not when the run ends, and a requested-but-never-executed tool call
 * must be reported as pending approval. Both were regressions (#29) that typechecked fine.
 */

/** A deferred promise, so a test can decide exactly when the run settles. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

async function* fromArray<T>(items: T[]): AsyncIterable<T> {
  for (const item of items) yield item;
}

/** Never yields, and never ends until released — stands in for a stream still open. */
function openStream(release: Promise<unknown>): AsyncIterable<never> {
  return {
    async *[Symbol.asyncIterator]() {
      await release;
    },
  };
}

function aiMessage(text: string[], toolCalls?: ToolCall[]) {
  return { text: fromArray(text), output: Promise.resolve({ tool_calls: toolCalls }) };
}

function toolCall(name: string, callId: string, output: unknown = "ok") {
  return {
    name,
    callId,
    output: Promise.resolve(output),
    status: Promise.resolve("success"),
  };
}

async function collect(run: AgentRun): Promise<MessageResponse[]> {
  const out: MessageResponse[] = [];
  for await (const chunk of streamMessages(run)) out.push(chunk);
  return out;
}

describe("streamMessages ordering", () => {
  it("emits a tool result without waiting for the run to finish", async () => {
    // `output` stays pending until the test releases it. If the tool pump awaits it — the #29
    // bug — nothing is yielded and this test times out instead of failing slowly in production.
    const gate = deferred<unknown>();
    const run: AgentRun = {
      messages: fromArray([aiMessage(["thinking"])]),
      toolCalls: fromArray([toolCall("query_transactions", "call-1")]),
      values: fromArray([]),
      output: gate.promise,
    };

    const chunks: MessageResponse[] = [];
    const iterator = streamMessages(run)[Symbol.asyncIterator]();

    // Drain until the tool result appears, WITHOUT settling the run.
    for (let i = 0; i < 3; i++) {
      const next = await iterator.next();
      if (next.done) break;
      chunks.push(next.value);
      if (next.value.type === "tool") break;
    }

    const tool = chunks.find((c) => c.type === "tool");
    expect(tool).toBeDefined();
    expect(tool?.data).toMatchObject({ tool_call_id: "call-1", name: "query_transactions" });

    gate.resolve({ messages: [] });
    await iterator.next().catch(() => undefined);
  });

  it("does not wait on run.output for a tool that produces no artifact", async () => {
    // The run never settles. A correct pump still emits both tool results; the buggy one parks on
    // the first and this hangs.
    const never = new Promise<unknown>(() => {});
    const run: AgentRun = {
      messages: fromArray([aiMessage([])]),
      toolCalls: fromArray([toolCall("list_categories", "c1"), toolCall("run_sql", "c2")]),
      values: openStream(never),
      output: never,
    };

    const seen: string[] = [];
    const iterator = streamMessages(run)[Symbol.asyncIterator]();
    while (seen.length < 2) {
      const next = await iterator.next();
      if (next.done) break;
      if (next.value.type === "tool") seen.push((next.value.data as { name: string }).name);
    }

    expect(seen).toEqual(["list_categories", "run_sql"]);
  });

  it("keeps each tool result next to its call rather than batching them at the end", async () => {
    const run: AgentRun = {
      messages: fromArray([aiMessage(["step one"]), aiMessage(["step two"])]),
      toolCalls: fromArray([toolCall("load_skill", "s1")]),
      values: fromArray([]),
      output: Promise.resolve({ messages: [] }),
    };

    const chunks = await collect(run);
    const toolIndex = chunks.findIndex((c) => c.type === "tool");

    expect(toolIndex).toBeGreaterThanOrEqual(0);
    // The tool result must not be the final chunk when AI text follows it.
    expect(toolIndex).toBeLessThan(chunks.length - 1);
  });
});

describe("streamMessages pending approvals", () => {
  const call: ToolCall = {
    name: "log_expense",
    args: { amount: 5 },
    id: "pending-1",
    type: "tool_call",
  };

  it("reports a requested call that never executed as pending", async () => {
    const run: AgentRun = {
      messages: fromArray([aiMessage(["logging that"], [call])]),
      // The gate paused before the tool ran, so the toolCalls stream yields nothing.
      toolCalls: fromArray([]),
      values: fromArray([]),
      output: Promise.resolve({ messages: [] }),
    };

    const chunks = await collect(run);
    const pending = chunks.find(
      (c) => (c.data as { pendingToolCallIds?: string[] }).pendingToolCallIds,
    );

    expect(pending).toBeDefined();
    expect((pending!.data as { pendingToolCallIds: string[] }).pendingToolCallIds).toEqual([
      "pending-1",
    ]);
  });

  it("reports nothing pending when the call did execute", async () => {
    const run: AgentRun = {
      messages: fromArray([aiMessage(["logging that"], [call])]),
      toolCalls: fromArray([toolCall("log_expense", "pending-1")]),
      values: fromArray([]),
      output: Promise.resolve({ messages: [] }),
    };

    const chunks = await collect(run);
    const pending = chunks.find(
      (c) => (c.data as { pendingToolCallIds?: string[] }).pendingToolCallIds,
    );

    // An auto-approved or already-approved call must never re-open the gate.
    expect(pending).toBeUndefined();
  });

  it("attributes pending ids to the AI message that requested them", async () => {
    const second: ToolCall = {
      name: "set_config",
      args: { key: "currency" },
      id: "pending-2",
      type: "tool_call",
    };
    const run: AgentRun = {
      messages: fromArray([aiMessage(["one"], [call]), aiMessage(["two"], [second])]),
      toolCalls: fromArray([toolCall("log_expense", "pending-1")]),
      values: fromArray([]),
      output: Promise.resolve({ messages: [] }),
    };

    const chunks = await collect(run);
    const pendings = chunks.filter(
      (c) => (c.data as { pendingToolCallIds?: string[] }).pendingToolCallIds,
    );

    // Only the un-executed call is pending, and it is reported once.
    expect(pendings).toHaveLength(1);
    expect((pendings[0].data as { pendingToolCallIds: string[] }).pendingToolCallIds).toEqual([
      "pending-2",
    ]);
  });
});

describe("streamMessages artifacts", () => {
  it("attaches an artifact collected from the values stream", async () => {
    const artifact = { chart: { rows: [{ x: 1 }] } };
    // A real ToolMessage — the collector filters on `ToolMessage.isInstance`, so a duck-typed
    // stand-in would pass the test while the production path skipped it.
    const snapshot = {
      messages: [
        new ToolMessage({
          content: "ok",
          tool_call_id: "chart-1",
          name: "render_chart",
          artifact,
        }),
      ],
    };

    const run: AgentRun = {
      messages: fromArray([aiMessage([])]),
      toolCalls: fromArray([toolCall("render_chart", "chart-1")]),
      values: fromArray([snapshot]),
      output: Promise.resolve(snapshot),
    };

    const chunks = await collect(run);
    const tool = chunks.find((c) => c.type === "tool");

    expect((tool?.data as { artifact?: unknown }).artifact).toEqual(artifact);
  });

  it("omits the artifact field for tools that produce none", async () => {
    const run: AgentRun = {
      messages: fromArray([aiMessage([])]),
      toolCalls: fromArray([toolCall("run_sql", "sql-1")]),
      values: fromArray([]),
      output: Promise.resolve({ messages: [] }),
    };

    const chunks = await collect(run);
    const tool = chunks.find((c) => c.type === "tool");

    expect(tool?.data).not.toHaveProperty("artifact");
  });
});

describe("streamMessages results a middleware returned itself", () => {
  // Such a call never runs the tool node, so it is not on `run.toolCalls`: only in the state.
  const answered = (callId: string) =>
    new ToolMessage({
      content: '{"ok":false,"error":"server_unavailable"}',
      tool_call_id: callId,
      name: "notes_list_notes",
      status: "error",
    });
  const call: ToolCall = { id: "call-1", name: "notes_list_notes", args: {}, type: "tool_call" };

  const pendingIds = (chunks: MessageResponse[]) =>
    chunks.flatMap((c) => (c.data as { pendingToolCallIds?: string[] }).pendingToolCallIds ?? []);
  const results = (chunks: MessageResponse[]) => chunks.filter((c) => c.type === "tool");

  it("streams it from a state snapshot and never reports it pending", async () => {
    const chunks = await collect({
      messages: fromArray([aiMessage([""], [call])]),
      toolCalls: fromArray([]),
      // Released after the AI message is in, as in a real run.
      values: (async function* () {
        await new Promise((r) => setTimeout(r, 0));
        yield { messages: [answered("call-1")] };
      })(),
      output: Promise.resolve({ messages: [answered("call-1")] }),
    });
    expect(results(chunks)).toHaveLength(1);
    expect(results(chunks)[0].data).toMatchObject({
      tool_call_id: "call-1",
      name: "notes_list_notes",
      status: "error",
    });
    expect(pendingIds(chunks)).toEqual([]);
  });

  it("finds it in the final state when no snapshot carried it", async () => {
    const chunks = await collect({
      messages: fromArray([aiMessage([""], [call])]),
      toolCalls: fromArray([]),
      values: fromArray([]),
      output: Promise.resolve({ messages: [answered("call-1")] }),
    });
    expect(results(chunks)).toHaveLength(1);
    expect(pendingIds(chunks)).toEqual([]);
  });

  it("sends a result once when both the execution stream and the state carry it", async () => {
    const chunks = await collect({
      messages: fromArray([aiMessage([""], [call])]),
      toolCalls: fromArray([toolCall("notes_list_notes", "call-1")]),
      values: fromArray([{ messages: [answered("call-1")] }]),
      output: Promise.resolve({ messages: [answered("call-1")] }),
    });
    expect(results(chunks)).toHaveLength(1);
  });

  it("ignores earlier results in the thread, and still reports a paused call", async () => {
    const chunks = await collect({
      messages: fromArray([aiMessage([""], [call])]),
      toolCalls: fromArray([]),
      values: fromArray([{ messages: [answered("call-from-an-earlier-turn")] }]),
      output: Promise.resolve({ messages: [answered("call-from-an-earlier-turn")] }),
    });
    expect(results(chunks)).toEqual([]);
    expect(pendingIds(chunks)).toEqual(["call-1"]);
  });
});

describe("streamMessages calls sent back by the resume", () => {
  it("answers them once, though an earlier run requested them", async () => {
    const message = "Not run. The user APPROVED this action, but it changed.";
    const inState = new ToolMessage({ tool_call_id: "c1", name: "log_expense", content: message });
    const run: AgentRun = {
      messages: fromArray([]),
      toolCalls: fromArray([]),
      values: fromArray([{ messages: [inState] }]),
      output: Promise.resolve({ messages: [inState] }),
    };
    const out: MessageResponse[] = [];
    const sentBack = [{ id: "c1", name: "log_expense", message }];
    for await (const chunk of streamMessages(run, { sentBack })) out.push(chunk);

    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      type: "tool",
      data: { tool_call_id: "c1", name: "log_expense", content: message, status: "error" },
    });
  });
});

describe("streamMessages a tool that threw", () => {
  // The execution stream rejects `output` with the raw error, while the state holds the error
  // result toolFailureMiddleware returned. This used to fail the whole stream.
  const threw = (callId: string) => {
    const output = Promise.reject(new Error("Error calling tool search_threads: 401"));
    output.catch(() => {});
    return { name: "gmail_search_threads", callId, output, status: Promise.resolve("error") };
  };
  const failed = new ToolMessage({
    content: '{"ok":false,"error":"tool_failed","message":"gmail_search_threads failed: 401"}',
    tool_call_id: "call-1",
    name: "gmail_search_threads",
    status: "error",
  });

  it("streams the middleware's result instead of failing the run", async () => {
    const chunks = await collect({
      messages: fromArray([aiMessage(["Gmail needs a sign-in."])]),
      toolCalls: fromArray([threw("call-1")]),
      values: fromArray([]),
      // A resumed turn: the call was requested before the pause, so only the tool stream knows it.
      output: Promise.resolve({ messages: [failed] }),
    });
    const results = chunks.filter((c) => c.type === "tool");
    expect(results).toHaveLength(1);
    expect(results[0].data).toMatchObject({
      tool_call_id: "call-1",
      name: "gmail_search_threads",
      status: "error",
      content: expect.stringContaining("tool_failed"),
    });
  });
});

describe("streamMessages malformed tool calls", () => {
  it("also finds one carried only as a v1 content block", async () => {
    const chunks = await collect({
      messages: fromArray([
        {
          text: fromArray(["I'll pull all your notes now."]),
          output: Promise.resolve({
            invalid_tool_calls: [],
            content: [
              { type: "text", text: "I'll pull all your notes now." },
              { type: "invalid_tool_call", id: "bad-1", name: "notes_list_notes", args: "" },
            ],
          }),
        },
      ]),
      toolCalls: fromArray([]),
      values: fromArray([]),
      output: Promise.resolve({ messages: [] }),
    });
    const text = chunks
      .map((c) => String((c.data as { content?: unknown }).content ?? ""))
      .join("");
    expect(text).toContain("The call to notes_list_notes had arguments that were not valid JSON");
  });

  it("shows a notice for a call whose arguments didn't parse, which never runs", async () => {
    const chunks = await collect({
      messages: fromArray([
        {
          text: fromArray(["I'll pull all your notes now."]),
          output: Promise.resolve({ invalid_tool_calls: [{ name: "notes_list_notes" }] }),
        },
      ]),
      toolCalls: fromArray([]),
      values: fromArray([]),
      output: Promise.resolve({ messages: [] }),
    });
    const text = chunks
      .map((c) => String((c.data as { content?: unknown }).content ?? ""))
      .join("");
    expect(text).toContain("I'll pull all your notes now.");
    expect(text).toContain("The call to notes_list_notes had arguments that were not valid JSON");
  });
});

describe("streamMessages server requests (MCP elicitation)", () => {
  const mcpCall: ToolCall = {
    name: "mail_search_threads",
    args: { query: "in:inbox" },
    id: "mcp-1",
    type: "tool_call",
  };
  const asked = {
    interruptId: "int-1",
    toolCallId: "mcp-1",
    server: "mail",
    tool: "search_threads",
    requests: { choice: { message: "Allow?", requestedSchema: { properties: {} } } },
  };

  it("reports a call paused on a server question as asking, never as awaiting approval", async () => {
    const run: AgentRun = {
      messages: fromArray([aiMessage([""], [mcpCall])]),
      toolCalls: fromArray([]),
      values: fromArray([]),
      output: Promise.resolve({ messages: [] }),
    };

    const out: MessageResponse[] = [];
    for await (const chunk of streamMessages(run, {
      readAsks: async () => ({ elicitations: [asked], questions: [] }),
    })) {
      out.push(chunk);
    }

    const approvals = out.flatMap(
      (c) => (c.data as { pendingToolCallIds?: string[] }).pendingToolCallIds ?? [],
    );
    expect(approvals).toEqual([]);
    const marker = out.find(
      (c) => (c.data as { pendingElicitations?: unknown }).pendingElicitations,
    );
    expect((marker!.data as { pendingElicitations: unknown[] }).pendingElicitations).toEqual([
      asked,
    ]);
  });

  it("shows no approval card when the questions cannot be read", async () => {
    // The run's own output says it paused on a server question, so the call is not an approval.
    const run: AgentRun = {
      messages: fromArray([aiMessage([""], [mcpCall])]),
      toolCalls: fromArray([]),
      values: fromArray([]),
      output: Promise.resolve({
        __interrupt__: [{ id: "int-1", value: { type: "mcp_elicitation" } }],
      }),
    };
    const out: MessageResponse[] = [];
    const failing = async () => {
      throw new Error("db down");
    };
    for await (const chunk of streamMessages(run, { readAsks: failing })) out.push(chunk);
    expect(out.some((c) => (c.data as { pendingToolCallIds?: string[] }).pendingToolCallIds)).toBe(
      false,
    );
  });

  it("still reports a real approval pause when the read fails", async () => {
    const run: AgentRun = {
      messages: fromArray([aiMessage([""], [mcpCall])]),
      toolCalls: fromArray([]),
      values: fromArray([]),
      output: Promise.resolve({ __interrupt__: [{ id: "h1", value: { actionRequests: [] } }] }),
    };
    const out: MessageResponse[] = [];
    const failing = async () => {
      throw new Error("db down");
    };
    for await (const chunk of streamMessages(run, { readAsks: failing })) out.push(chunk);
    expect(out.some((c) => (c.data as { pendingToolCallIds?: string[] }).pendingToolCallIds)).toBe(
      true,
    );
  });
});

describe("streamMessages Cameron's own questions (ask_owner)", () => {
  const question = {
    type: "owner_question" as const,
    kind: "choice" as const,
    toolCallId: "q1",
    question: "Which account?",
    options: [{ label: "CREDIT" }, { label: "CHECKING" }],
    allowOwnAnswer: true,
  };
  const pending = { interruptId: "int-q", toolCallId: "q1", question };
  const paused = (): AgentRun => ({
    messages: fromArray([
      aiMessage([""], [{ name: "ask_owner", args: {}, id: "q1", type: "tool_call" }]),
    ]),
    toolCalls: fromArray([]),
    values: fromArray([]),
    output: Promise.resolve({ __interrupt__: [{ id: "int-q", value: question }] }),
  });
  const read = async (readAsks: () => Promise<PendingAsks>) => {
    const out: MessageResponse[] = [];
    for await (const chunk of streamMessages(paused(), { readAsks })) out.push(chunk);
    return out.map((c) => c.data as AIMessageData);
  };

  it("sends the question on its own marker, never as awaiting approval", async () => {
    const out = await read(async () => ({ elicitations: [], questions: [pending] }));
    expect(out.flatMap((d) => d.pendingToolCallIds ?? [])).toEqual([]);
    const marker = out.find((d) => d.pendingQuestions);
    expect(marker?.pendingQuestions).toEqual([pending]);
    expect(marker).not.toHaveProperty("pendingElicitations");
  });

  it("is not shown as an approval when the questions can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await read(async () => {
      throw new Error("db down");
    });
    expect(out.flatMap((d) => d.pendingToolCallIds ?? [])).toEqual([]);
  });
});

describe("streamMessages suspended calls", () => {
  it("sends no result for a call the run ended while it was paused", async () => {
    // langchain settles a still-pending call at the end of the run with no output.
    const suspended = {
      name: "mail_search_threads",
      callId: "mcp-1",
      output: Promise.resolve(undefined),
      status: Promise.resolve("finished"),
    };
    const run: AgentRun = {
      messages: fromArray([]),
      toolCalls: fromArray([suspended]),
      values: fromArray([]),
      output: Promise.resolve({ messages: [] }),
    };
    expect((await collect(run)).filter((c) => c.type === "tool")).toEqual([]);
  });
});

describe("streamMessages model", () => {
  it("names the model once, on the run's first agent chunk", async () => {
    const run: AgentRun = {
      messages: fromArray([aiMessage(["a", "b"]), aiMessage(["c"])]),
      toolCalls: fromArray([]),
      values: fromArray([]),
      output: Promise.resolve({ messages: [] }),
    };
    const model = { provider: "google", model: "b", baseUrl: "https://private.example" };
    const out: MessageResponse[] = [];
    for await (const chunk of streamMessages(run, { model })) out.push(chunk);
    expect(out.map((c) => (c.data as { model?: unknown }).model)).toEqual([
      { provider: "google", model: "b" },
      undefined,
      undefined,
    ]);
  });
});

describe("streamMessages model on a question", () => {
  it("doesn't name the model on a server question it hasn't replied to", async () => {
    const run: AgentRun = {
      messages: fromArray([]),
      toolCalls: fromArray([]),
      values: fromArray([]),
      output: Promise.resolve({ messages: [] }),
    };
    const asked = [{ interruptId: "i1" }] as unknown as PendingElicitation[];
    const out: MessageResponse[] = [];
    const opts = {
      model: { provider: "google", model: "b" },
      readAsks: async () => ({ elicitations: asked, questions: [] }),
    };
    for await (const chunk of streamMessages(run, opts)) out.push(chunk);
    expect(out).toHaveLength(1);
    expect(out[0].data).toMatchObject({ pendingElicitations: asked });
    expect(out[0].data).not.toHaveProperty("model");
  });
});

describe("streamMessages results read from the state", () => {
  it("sends a document reading with its reader, before the run ends", async () => {
    const gate = deferred<unknown>();
    const artifact = { readBy: { provider: "google", model: "b" } };
    const call: ToolCall = { id: "d1", name: "read_document", args: {}, type: "tool_call" };
    const result = new ToolMessage({
      tool_call_id: "d1",
      name: "read_document",
      content: "{}",
      artifact,
    });
    async function* snapshots() {
      // After the call was requested, as the graph does.
      await new Promise((r) => setTimeout(r, 5));
      yield { messages: [result] };
    }
    const run: AgentRun = {
      messages: fromArray([aiMessage([], [call])]),
      toolCalls: fromArray([toolCall("read_document", "d1", "{}")]),
      values: snapshots(),
      output: gate.promise,
    };
    const sent: MessageResponse[] = [];
    for await (const chunk of streamMessages(run)) {
      if (chunk.type !== "tool") continue;
      sent.push(chunk);
      gate.resolve({ messages: [result] });
    }
    expect(sent.map((c) => c.data)).toMatchObject([{ tool_call_id: "d1", artifact }]);
  });
});
