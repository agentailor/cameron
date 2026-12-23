import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ findRunByThread: vi.fn() }));
const run = (id: string) => ({
  id,
  taskName: "email",
  sourceKind: "channel",
  slot: new Date(0),
  trigger: "message",
  status: "done",
  startedAt: new Date(0),
  attempts: 1,
  ref: "t",
});
vi.mock("@/lib/repositories/taskRepository", () => ({
  getRun: async (id: string) => run(id),
  getRunGrants: async () => [],
  getThreadDeletedAt: async () => null,
  getRunSummary: async (id: string) => `saved on ${id}`,
  findRunByThread: h.findRunByThread,
}));
vi.mock("@/lib/repositories/threadRepository", () => ({ getRunError: async () => null }));
vi.mock("@/lib/repositories/writeRecordRepository", () => ({ listForRun: async () => [] }));
vi.mock("@/lib/tasks/registry", () => ({ getTask: vi.fn() }));
vi.mock("@/lib/tasks/toolInfo", () => ({ listServerTools: vi.fn() }));
vi.mock("@/services/agentService", () => ({
  fetchThreadHistory: async () => [
    { type: "human", data: { id: "h1", content: "first" } },
    { type: "ai", data: { id: "a1", content: "First answer." } },
    { type: "human", data: { id: "h2", content: "second" } },
    { type: "ai", data: { id: "a2", content: "Second answer." } },
  ],
}));
vi.mock("@/lib/auth/requireOwner", () => ({ requireOwner: async () => ({ ok: true }) }));

const { GET } = await import("./route");
const summaryFor = async (id: string) => {
  const res = await GET(new Request("http://x"), { params: Promise.resolve({ id }) });
  return (await res.json()).summary;
};

beforeEach(() => h.findRunByThread.mockResolvedValue(run("newer")));

describe("GET /api/tasks/runs/[id]", () => {
  it("shows an earlier run of a conversation its own answer, not the newest run's", async () => {
    expect(await summaryFor("older")).toBe("saved on older");
    expect(await summaryFor("newer")).toBe("Second answer.");
  });
});
