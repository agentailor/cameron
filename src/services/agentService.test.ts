import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AIMessage, HumanMessage, type BaseMessage } from "@langchain/core/messages";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { tool } from "@langchain/core/tools";
import { MemorySaver } from "@langchain/langgraph";
import { createAgent } from "langchain";
import { z } from "zod";
import type { AIMessageData } from "@/types/message";
import { claimThread } from "@/lib/chat/runClaims";

const h = vi.hoisted(() => ({
  ensureAgent: vi.fn(),
  getHistory: vi.fn(),
  getPendingInterrupts: vi.fn(),
  clearRunError: vi.fn(),
  kind: vi.fn(() => "chat"),
  setRunError: vi.fn(),
  modelSettings: vi.fn(async (): Promise<unknown> => null),
}));
vi.mock("@/lib/agent", () => ({ ensureAgent: h.ensureAgent }));
vi.mock("@/lib/agent/memory", () => ({
  getHistory: h.getHistory,
  getPendingInterrupts: h.getPendingInterrupts,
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
