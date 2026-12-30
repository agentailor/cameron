import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AIMessage,
  HumanMessage,
  type BaseMessage,
  type ToolMessage,
} from "@langchain/core/messages";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { tool } from "@langchain/core/tools";
import { MemorySaver } from "@langchain/langgraph";
import { createAgent } from "langchain";
import { z } from "zod";
import type { AIMessageData, MessageOptions, MessageResponse } from "@/types/message";
import { askOwner } from "@/lib/agent/tools/ownerQuestions";
import { toolFailureMiddleware } from "@/lib/agent/toolFailures";
import { pausedResultsOf } from "@/lib/agent/pausedResults";
import { claimThread } from "@/lib/chat/runClaims";

const h = vi.hoisted(() => ({
  ensureAgent: vi.fn(),
  getHistory: vi.fn(),
  getPendingInterrupts: vi.fn(),
  getPausedResults: vi.fn(async (): Promise<unknown[]> => []),
  clearRunError: vi.fn(),
  kind: vi.fn(() => "chat"),
  setRunError: vi.fn(),
  modelSettings: vi.fn(async (): Promise<unknown> => null),
}));
vi.mock("@/lib/agent", () => ({ ensureAgent: h.ensureAgent }));
vi.mock("@/lib/agent/memory", () => ({
  getHistory: h.getHistory,
  getPendingInterrupts: h.getPendingInterrupts,
  getPausedResults: h.getPausedResults,
  getCheckpointRelease: async () => null,
}));
vi.mock("@/lib/repositories/threadRepository", () => ({
  getById: async () => ({ id: "t", kind: h.kind() }),
  setRunError: h.setRunError,
  getRunError: async () => null,
  clearRunError: h.clearRunError,
}));
vi.mock("@/lib/thread", () => ({ ensureThread: vi.fn() }));
vi.mock("@/lib/chat/chatGrants", () => ({ chatGrantedTools: async () => [] }));
vi.mock("@/lib/config/timezone", () => ({ ownerTimezone: async () => ({ timeZone: "UTC" }) }));
vi.mock("@/lib/storage/content", () => ({ processAttachmentsForAI: vi.fn() }));
vi.mock("@/lib/security/approvalLog", () => ({ logApprovalDecisions: vi.fn() }));
vi.mock("@/lib/agent/modelSettings", () => ({ readThreadModelSettings: h.modelSettings }));

const { ResumeRefusedError, fetchChatState, recordRunError, streamResponse } =
  await import("./agentService");
const { RunTimedOutError } = await import("@/lib/agent/runErrors");

const args = { amount: 12 };
const step = new AIMessage({
  id: "a1",
  content: "",
  tool_calls: [
    { id: "c1", name: "log_expense", args },
    { id: "c2", name: "run_sql", args: {} },
  ],
});
const paused = [{ value: { actionRequests: [{ name: "log_expense", args }] } }];

beforeEach(() => {
  h.getHistory.mockResolvedValue([new HumanMessage("log 12 lunch"), step]);
  h.getPendingInterrupts.mockResolvedValue(paused);
});
afterEach(() => {
  vi.restoreAllMocks();
  h.clearRunError.mockClear();
});

const pendingIn = (messages: { data: unknown }[]) =>
  messages.flatMap((m) => (m.data as AIMessageData).pendingToolCallIds ?? []);

describe("fetchChatState", () => {
  it("shows the waiting approval while nothing runs", async () => {
    const state = await fetchChatState("t");
    expect(state.running).toBe(false);
    expect(pendingIn(state.messages)).toEqual(["c1"]);
  });

  it("reports a run in progress and hides the approval it is answering", async () => {
    const release = claimThread("t")!;
    const state = await fetchChatState("t");
    release();
    expect(state.running).toBe(true);
    expect(pendingIn(state.messages)).toEqual([]);
  });

  it("throws instead of answering with an empty chat", async () => {
    h.getHistory.mockRejectedValue(new Error("db down"));
    await expect(fetchChatState("t")).rejects.toThrow("db down");
  });
});

describe("recordRunError", () => {
  it("sends a chat to its model button and a run to Settings", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const unknownModel = Object.assign(new Error("no such model"), { status: 404 });
    expect((await recordRunError("t", unknownModel)).message).toContain("model button");
    h.kind.mockReturnValueOnce("task");
    expect((await recordRunError("t", unknownModel)).message).toContain("in Settings");
  });
});

describe("streamResponse", () => {
  it("runs the chat on its own model and names it to the client", async () => {
    const modelSettings = { provider: "google", model: "own", baseUrl: null };
    h.modelSettings.mockResolvedValue(modelSettings);
    h.getPendingInterrupts.mockResolvedValue([]);
    const streamEvents = vi.fn().mockRejectedValue(new Error("stop here"));
    h.ensureAgent.mockResolvedValue({ streamEvents });
    await expect(streamResponse({ threadId: "t", userText: "hi" })).rejects.toThrow();
    expect(h.modelSettings).toHaveBeenCalledWith("t");
    expect(h.ensureAgent).toHaveBeenLastCalledWith(expect.objectContaining({ modelSettings }));
  });

  it("records on a new message every call of the step it replaces", async () => {
    const streamEvents = vi.fn().mockRejectedValue(new Error("stop here"));
    h.ensureAgent.mockResolvedValue({ streamEvents });
    await expect(streamResponse({ threadId: "t", userText: "make it 15" })).rejects.toThrow();
    const [message] = (streamEvents.mock.calls[0][0] as { messages: BaseMessage[] }).messages;
    expect(message.additional_kwargs).toEqual({ replacedCallIds: ["c1", "c2"] });
  });

  it("adds nothing when no approval was waiting", async () => {
    h.getPendingInterrupts.mockResolvedValue([]);
    const streamEvents = vi.fn().mockRejectedValue(new Error("stop here"));
    h.ensureAgent.mockResolvedValue({ streamEvents });
    await expect(streamResponse({ threadId: "t", userText: "hi" })).rejects.toThrow();
    const [message] = (streamEvents.mock.calls[0][0] as { messages: BaseMessage[] }).messages;
    expect(message.additional_kwargs).toEqual({});
  });

  it("refuses an approval nothing waits on, leaving the thread's last failure", async () => {
    h.ensureAgent.mockResolvedValue({
      graph: { getState: async () => ({ tasks: [], values: { messages: [step] } }) },
    });
    const late = streamResponse({
      threadId: "t",
      userText: "",
      opts: { decisions: { c1: "allow" } },
    });
    await expect(late).rejects.toBeInstanceOf(ResumeRefusedError);
    expect(h.clearRunError).not.toHaveBeenCalled();
  });

  it("ends a run stuck in a tool at the time limit", async () => {
    class OneCall extends BaseChatModel {
      _llmType() {
        return "one-call";
      }
      bindTools() {
        return this;
      }
      async _generate() {
        const message = new AIMessage({
          content: "",
          tool_calls: [{ id: "c9", name: "stuck", args: {} }],
        });
        return { generations: [{ message, text: "" }] };
      }
    }
    const stuck = tool(() => new Promise<string>(() => {}), {
      name: "stuck",
      description: "Never returns",
      schema: z.object({}),
    });
    h.getPendingInterrupts.mockResolvedValue([]);
    h.ensureAgent.mockResolvedValue(
      createAgent({ model: new OneCall({}), tools: [stuck], checkpointer: new MemorySaver() }),
    );
    const soon = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(soon.signal);
    setTimeout(() => soon.abort(new Error("time")), 200);

    const run = await streamResponse({ threadId: "t", userText: "go" });
    const drain = async () => {
      for await (const chunk of run) void chunk;
    };
    await expect(drain()).rejects.toBeInstanceOf(RunTimedOutError);
  });
});

describe("Cameron's questions in chat", () => {
  const QUESTION = {
    question: "Which account?",
    options: [{ label: "CREDIT" }, { label: "CHECKING" }],
  };

  /** Asks and logs in one step, then answers; keeps every request it was sent. */
  class Asks extends BaseChatModel {
    seen: BaseMessage[][] = [];
    _llmType() {
      return "asks";
    }
    bindTools() {
      return this;
    }
    async _generate(messages: BaseMessage[]) {
      this.seen.push(messages);
      const first = this.seen.length === 1;
      const message = new AIMessage({
        content: first ? "" : "Done.",
        tool_calls: first
          ? [
              { id: "q1", name: "ask_owner", args: QUESTION },
              { id: "w1", name: "write", args: {} },
            ]
          : [],
      });
      return { generations: [{ message, text: "" }] };
    }
  }

  async function pausedChat() {
    const wrote = vi.fn(() => '{"ok":true}');
    const write = tool(wrote, { name: "write", description: "Writes", schema: z.object({}) });
    const model = new Asks({});
    const checkpointer = new MemorySaver();
    const agent = createAgent({
      model,
      tools: [askOwner, write],
      checkpointer,
      middleware: [toolFailureMiddleware()],
    });
    h.ensureAgent.mockResolvedValue(agent);
    const state = () => agent.graph.getState({ configurable: { thread_id: "t" } });
    h.getPendingInterrupts.mockImplementation(async () =>
      (await state()).tasks.flatMap((t) => t.interrupts ?? []),
    );
    h.getPausedResults.mockImplementation(async () => {
      const tuple = await checkpointer.getTuple({ configurable: { thread_id: "t" } });
      return pausedResultsOf(tuple?.pendingWrites ?? []);
    });
    h.getHistory.mockImplementation(async () => (await state()).values.messages ?? []);
    const send = async (opts?: MessageOptions, userText = "") => {
      const out: MessageResponse[] = [];
      const run = await streamResponse({ threadId: "t", userText, opts });
      for await (const chunk of run) out.push(chunk);
      return out;
    };
    const asked = (await send(undefined, "log it")).flatMap(
      (c) => (c.data as AIMessageData).pendingQuestions ?? [],
    );
    return { model, wrote, send, asked };
  }

  it("offers the tool, pauses on the question, and goes on with the answer", async () => {
    const { model, wrote, send, asked } = await pausedChat();
    expect(h.ensureAgent).toHaveBeenLastCalledWith(expect.objectContaining({ askOwner: "chat" }));
    expect(asked).toMatchObject([{ toolCallId: "q1", question: { question: "Which account?" } }]);
    // A reload shows the same card.
    const { messages } = await fetchChatState("t");
    expect((messages.at(-1)!.data as AIMessageData).pendingQuestions).toEqual(asked);
    // And that the write beside it is done.
    expect(messages.find((m) => m.type === "tool")?.data).toMatchObject({ tool_call_id: "w1" });

    const out = await send({
      questions: { [asked[0].interruptId]: { action: "answer", choice: "CREDIT" } },
    });
    const answer = out.find((c) => c.type === "tool" && c.data.id === "q1");
    expect(JSON.parse(String(answer!.data.content))).toMatchObject({ choice: "CREDIT" });
    // The write beside the question ran once, before the answer.
    expect(wrote).toHaveBeenCalledTimes(1);
    const results = model.seen[1].filter((m) => m.type === "tool").map((m) => m.content);
    expect(results).toHaveLength(2);
    expect(results).toContain('{"ok":true}');
  });

  it("refuses an answer that isn't one of the options, still waiting", async () => {
    const { send, asked } = await pausedChat();
    const id = asked[0].interruptId;
    await expect(
      send({ questions: { [id]: { action: "answer", choice: "SAVINGS" } } }),
    ).rejects.toBeInstanceOf(ResumeRefusedError);
    const { messages } = await fetchChatState("t");
    expect((messages.at(-1)!.data as AIMessageData).pendingQuestions).toEqual(asked);
  });

  it("lets a typed message replace it, keeping the result of the write beside it", async () => {
    const { model, wrote, send } = await pausedChat();
    await send(undefined, "never mind");
    const result = (id: string) =>
      JSON.parse(
        String(model.seen[1].find((m) => (m as ToolMessage).tool_call_id === id)!.content),
      );
    expect(result("q1").error).toBe("not_answered");
    expect(result("w1")).toEqual({ ok: true });
    expect(wrote).toHaveBeenCalledTimes(1);
    const { messages } = await fetchChatState("t");
    expect(messages.flatMap((m) => (m.data as AIMessageData).pendingQuestions ?? [])).toEqual([]);
    expect(messages.filter((m) => m.type === "tool")).toHaveLength(1);
  });
});
