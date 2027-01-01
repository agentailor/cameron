import { beforeEach, describe, expect, it, vi } from "vitest";
import { AIMessage, HumanMessage } from "@langchain/core/messages";

const h = vi.hoisted(() => ({ thread: vi.fn(), history: vi.fn(), recorded: vi.fn() }));
vi.mock("@/lib/auth/requireOwner", () => ({ requireOwner: async () => ({ ok: true }) }));
vi.mock("@/lib/repositories/threadRepository", () => ({ getById: h.thread }));
vi.mock("@/lib/repositories/modelUsageRepository", () => ({ listForThread: h.recorded }));
vi.mock("@/lib/agent/memory", () => ({ getHistory: h.history }));

const { GET } = await import("./route");
const get = () => GET(new Request("http://x"), { params: Promise.resolve({ id: "t" }) });

beforeEach(() => {
  h.thread.mockResolvedValue({ kind: "chat" });
  h.recorded.mockResolvedValue([]);
  h.history.mockResolvedValue([
    new HumanMessage({ id: "h1", content: "hi" }),
    new AIMessage({
      content: "hello",
      usage_metadata: { input_tokens: 100, output_tokens: 5, total_tokens: 105 },
    }),
  ]);
});

describe("GET /api/agent/threads/[id]/usage", () => {
  it("serves a chat's length, its total and each message's share", async () => {
    const body = await (await get()).json();
    expect(body).toMatchObject({
      context: 105,
      total: { calls: 1, input: 100, cost: null },
      turns: [{ messageId: "h1", calls: 1 }],
    });
    // Figures only: nothing from the conversation.
    expect(JSON.stringify(body)).not.toContain("hello");
  });

  it("is not found for a run's thread or a deleted chat", async () => {
    h.thread.mockResolvedValue({ kind: "task" });
    expect((await get()).status).toBe(404);
    h.thread.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
  });
});
