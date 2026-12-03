import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ get: vi.fn(), listTools: vi.fn() }));

vi.mock("@/lib/repositories/ownTaskRepository", () => ({ get: h.get, count: async () => 0 }));
vi.mock("@/lib/repositories/toolGrantRepository", () => ({ listTools: h.listTools }));
vi.mock("@/lib/repositories/mcpServerRepository", () => ({ list: async () => [] }));
vi.mock("@/lib/repositories/mcpServerCatalogRepository", () => ({
  listByServerIds: async () => [],
}));
vi.mock("@/lib/mcp/connector", () => ({ needsAuth: () => false }));
vi.mock("@/lib/config/timezone", () => ({
  ownerTimezone: async () => ({ timezone: "Europe/Paris" }),
}));
vi.mock("@/lib/repositories/taskRepository", () => ({}));
vi.mock("@/lib/agent/memory", () => ({ deleteThreadCheckpoints: vi.fn() }));
vi.mock("./registry", () => ({
  isBuiltInName: (name: string) => name === "weekly-digest",
  refreshOwnTasks: vi.fn(),
}));

const { validateDraft } = await import("./validateDraft");

const draft = {
  name: "monthly-dining",
  description: "Report last month's dining.",
  schedule: "0 9 1 * *",
  brief: "Report the total.",
};
const stored = { ...draft, version: "2026-12-01 10:00:00.000" };
const now = new Date("2026-12-03T12:00:00Z");

beforeEach(() => {
  vi.resetAllMocks();
  h.get.mockResolvedValue(null);
  h.listTools.mockResolvedValue([]);
});

describe("validateDraft", () => {
  it("checks a new name as a new task, with no edit", async () => {
    const v = await validateDraft(draft, { now, servers: [] });
    expect(v).toMatchObject({ ok: true, task: { name: "monthly-dining" } });
    expect(v.edit).toBeUndefined();
  });

  it("checks one of the owner's names as a change: what changes, the grants it removes", async () => {
    h.get.mockResolvedValue(stored);
    h.listTools.mockResolvedValue(["run_sql"]);
    const v = await validateDraft({ ...draft, schedule: "0 9 * * 1" }, { now, servers: [] });
    expect(v).toMatchObject({
      ok: true,
      edit: {
        version: stored.version,
        changes: { schedule: { from: "0 9 1 * *", to: "0 9 * * 1" } },
        removesGrants: ["run_sql"],
      },
    });
    expect(h.listTools).toHaveBeenCalledWith({ kind: "task", id: "monthly-dining" });
  });

  it("refuses a change that changes nothing", async () => {
    h.get.mockResolvedValue(stored);
    expect(await validateDraft(draft, { now, servers: [] })).toMatchObject({
      ok: false,
      problems: [{ field: "task" }],
    });
  });

  it("refuses a built-in task's name, saying it can't be changed", async () => {
    expect(
      await validateDraft({ ...draft, name: "weekly-digest" }, { now, servers: [] }),
    ).toMatchObject({
      ok: false,
      problems: [{ field: "name", message: expect.stringMatching(/can't be changed/) }],
    });
  });
});
