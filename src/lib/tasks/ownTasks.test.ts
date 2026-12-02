import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  get: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/lib/repositories/ownTaskRepository", () => ({
  get: h.get,
  count: h.count,
  create: h.create,
}));
vi.mock("./registry", () => ({
  isBuiltInName: (name: string) => name === "weekly-digest",
  refreshOwnTasks: h.refresh,
}));

const { ConflictError } = await import("@/lib/database/errors");
const { MAX_OWN_TASKS, checkNewTask, createOwnTask } = await import("./ownTasks");

const draft = {
  name: "monthly-dining",
  description: "Report last month's dining.",
  schedule: "0 9 1 * *",
  brief: "Report the total.",
};

beforeEach(() => {
  vi.resetAllMocks();
  h.get.mockResolvedValue(null);
  h.count.mockResolvedValue(0);
});

describe("checkNewTask", () => {
  it("accepts a valid task with a free name, under the cap", async () => {
    expect(await checkNewTask(draft)).toMatchObject({ ok: true, task: { name: "monthly-dining" } });
  });

  it("refuses a built-in task's name, and one of the owner's", async () => {
    expect(await checkNewTask({ ...draft, name: "weekly-digest" })).toMatchObject({
      ok: false,
      problems: [{ field: "name", message: expect.stringMatching(/built-in/) }],
    });
    h.get.mockResolvedValue({ name: "monthly-dining" });
    expect(await checkNewTask(draft)).toMatchObject({
      ok: false,
      problems: [{ field: "name", message: expect.stringMatching(/already have/) }],
    });
  });

  it("refuses past the cap, beside any other problem", async () => {
    h.count.mockResolvedValue(MAX_OWN_TASKS);
    const result = await checkNewTask({ ...draft, schedule: "never" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems.map((p) => p.field)).toEqual(["schedule", "count"]);
  });
});

describe("createOwnTask", () => {
  it("stores it and reloads the registry", async () => {
    expect(await createOwnTask(draft)).toMatchObject({ ok: true });
    expect(h.create).toHaveBeenCalledWith(expect.objectContaining({ name: "monthly-dining" }));
    expect(h.refresh).toHaveBeenCalled();
  });

  it("stores nothing for a refused task", async () => {
    await createOwnTask({ ...draft, name: "weekly-digest" });
    expect(h.create).not.toHaveBeenCalled();
  });

  it("turns a lost race for the name into a refusal", async () => {
    h.create.mockRejectedValue(new ConflictError());
    expect(await createOwnTask(draft)).toMatchObject({
      ok: false,
      problems: [{ field: "name" }],
    });
    expect(h.refresh).not.toHaveBeenCalled();
  });
});
