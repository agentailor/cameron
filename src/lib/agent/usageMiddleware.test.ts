import { beforeEach, describe, expect, it, vi } from "vitest";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessage, HumanMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";
import { MemorySaver } from "@langchain/langgraph";
import { createAgent } from "langchain";

vi.mock("@/lib/storage/upload", () => ({
  getFileWithType: vi.fn(async () => ({ buffer: Buffer.from("x"), contentType: "image/png" })),
}));
vi.mock("@/lib/repositories/transactionRepository", () => ({}));
vi.mock("@/lib/documents/vision", () => ({
  isReadableType: () => true,
  readWithModel: vi.fn(
    async (_m, _f, _q, opts: { onReply?: (reply: AIMessage) => Promise<void> }) => {
      await opts.onReply?.(readerReply);
      // Paid for, though nothing could be read from it.
      throw new Error("no reading");
    },
  ),
}));
const save = vi.hoisted(() => vi.fn());
vi.mock("@/lib/repositories/modelUsageRepository", () => ({ record: save }));

import { createUsageRecorder } from "@/lib/usage/record";
import { createDocumentTools } from "./tools/documents";
import { invalidToolCallMiddleware } from "./invalidToolCalls";
import { modelSwitchNoteMiddleware } from "./modelSwitchNote";
import { usageMiddleware } from "./usageMiddleware";

const usage = (input: number) => ({
  usage_metadata: { input_tokens: input, output_tokens: 1, total_tokens: input + 1 },
});
const readerReply = new AIMessage({ content: "", ...usage(5000) });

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
  async _generate(): Promise<ChatResult> {
    const message = this.replies.shift()!;
    return { generations: [{ text: "", message }] };
  }
}

const MODEL = { provider: "anthropic", model: "a" };
const READER = { provider: "google", model: "r" };

async function run(replies: AIMessage[]) {
  const model = new Scripted(replies);
  const recordUsage = createUsageRecorder({ origin: "task", runId: "run-1" });
  const agent = createAgent({
    model,
    tools: createDocumentTools({ model, reader: READER, recordUsage }),
    checkpointer: new MemorySaver(),
    middleware: [
      modelSwitchNoteMiddleware(MODEL),
      invalidToolCallMiddleware(),
      usageMiddleware(MODEL, recordUsage),
    ],
  });
  return agent.invoke(
    { messages: [new HumanMessage({ id: "h1", content: "hi" })] },
    { configurable: { thread_id: "t1" } },
  );
}

beforeEach(() => void save.mockReset());

describe("usage recording", () => {
  it("records the agent's calls and a document reading against the same message", async () => {
    await run([
      new AIMessage({
        content: "",
        tool_calls: [{ id: "c1", name: "read_document", args: { fileKey: "k" } }],
        ...usage(100),
      }),
      new AIMessage({ content: "done", ...usage(200) }),
    ]);
    const rows = save.mock.calls.map(([row]) => row);
    expect(rows.map((r) => [r.purpose, r.model, r.input])).toEqual([
      ["agent", "a", 100],
      ["reader", "r", 5000],
      ["agent", "a", 200],
    ]);
    for (const row of rows) {
      expect(row).toMatchObject({
        origin: "task",
        runId: "run-1",
        threadId: "t1",
        messageId: "h1",
      });
    }
  });

  it("records the id each reply is saved under, so none is counted twice", async () => {
    const result = await run([new AIMessage({ content: "done", ...usage(100) })]);
    const saved = result.messages.at(-1)?.id;
    expect(saved).toBeTruthy();
    expect(save.mock.calls[0][0].replyId).toBe(saved);
  });

  it("counts every attempt of a step retried for a malformed call", async () => {
    await run([
      new AIMessage({
        content: "",
        invalid_tool_calls: [{ id: "c1", name: "read_document", args: "{", error: "bad" }],
        ...usage(100),
      }),
      new AIMessage({ content: "done", ...usage(150) }),
    ]);
    expect(save.mock.calls.map(([row]) => row.input)).toEqual([100, 150]);
  });

  it("never fails a reply because its usage couldn't be saved", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    save.mockRejectedValue(new Error("database down"));
    const result = await run([new AIMessage({ content: "done", ...usage(100) })]);
    expect(result.messages.at(-1)?.content).toBe("done");
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
