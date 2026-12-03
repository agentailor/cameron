import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  get: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
  updateIfUnchanged: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/lib/repositories/ownTaskRepository", () => ({
  get: h.get,
  count: h.count,
  create: h.create,
  updateIfUnchanged: h.updateIfUnchanged,
}));
vi.mock("./registry", () => ({
  isBuiltInName: (name: string) => name === "weekly-digest",
  refreshOwnTasks: h.refresh,
}));

const { ConflictError } = await import("@/lib/database/errors");
const { MAX_OWN_TASKS, checkNewTask, checkTaskChange, createOwnTask, diffTask, updateOwnTask } =
  await import("./ownTasks");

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

const stored = {
  ...draft,
  tools: ["run_sql"],
  version: "2026-12-01 10:00:00.000",
  createdAt: new Date("2026-12-01T10:00:00.000Z"),
  updatedAt: new Date("2026-12-01T10:00:00.000Z"),
};

describe("diffTask", () => {
  it("lists only what changed, tools as added and removed", () => {
    const next = { ...stored, schedule: "0 9 * * 1", tools: ["log_expense"] };
    expect(diffTask(stored, next)).toEqual({
      schedule: { from: "0 9 1 * *", to: "0 9 * * 1" },
      tools: { added: ["log_expense"], removed: ["run_sql"] },
    });
  });

  it("reads a missing time zone as the owner's, the same as an absent one", () => {
    expect(diffTask({ ...stored, timezone: undefined }, { ...stored })).toEqual({});
    expect(diffTask(stored, { ...stored, timezone: "Europe/Paris" })).toEqual({
      timezone: { from: null, to: "Europe/Paris" },
    });
  });
});

describe("checkTaskChange", () => {
  it("accepts a valid change, with what changes", () => {
    expect(
      checkTaskChange({ ...stored, brief: "Report the total and the top 3." }, stored),
    ).toMatchObject({ ok: true, changes: { brief: { to: "Report the total and the top 3." } } });
  });

  it("refuses a draft that changes nothing", () => {
    expect(checkTaskChange({ ...stored, brief: " Report the total. " }, stored)).toMatchObject({
      ok: false,
      problems: [{ field: "task", message: expect.stringMatching(/Nothing changes/) }],
    });
  });

  it("refuses an invalid change without a name or cap check", () => {
    h.count.mockResolvedValue(MAX_OWN_TASKS);
    expect(checkTaskChange({ ...stored, schedule: "weekly" }, stored)).toMatchObject({
      ok: false,
      problems: [{ field: "schedule" }],
    });
  });
});

describe("updateOwnTask", () => {
  const change = { ...stored, schedule: "0 9 * * 1" };

  it("writes at the validated version, reloads the registry and reports the removed grants", async () => {
    h.get.mockResolvedValue(stored);
    h.updateIfUnchanged.mockResolvedValue({ status: "updated", removedGrants: ["run_sql"] });
    expect(await updateOwnTask(change, stored.version)).toMatchObject({
      ok: true,
      task: { schedule: "0 9 * * 1" },
      removedGrants: ["run_sql"],
    });
    expect(h.updateIfUnchanged).toHaveBeenCalledWith(
      expect.objectContaining({ name: "monthly-dining" }),
      stored.version,
    );
    expect(h.refresh).toHaveBeenCalled();
  });

  it("refuses as stale a task that moved on since validation, writing nothing", async () => {
    h.get.mockResolvedValue({ ...stored, version: "2026-12-02 08:00:00.000" });
    expect(await updateOwnTask(change, stored.version)).toEqual({ ok: false, error: "stale" });
    expect(h.updateIfUnchanged).not.toHaveBeenCalled();
  });

  it("passes on the repository's stale, from the locked re-check", async () => {
    h.get.mockResolvedValue(stored);
    h.updateIfUnchanged.mockResolvedValue({ status: "stale" });
    expect(await updateOwnTask(change, stored.version)).toEqual({ ok: false, error: "stale" });
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it("refuses a task that's gone, and an invalid change", async () => {
    expect(await updateOwnTask(change, stored.version)).toEqual({ ok: false, error: "not_found" });
    h.get.mockResolvedValue(stored);
    expect(await updateOwnTask({ ...change, schedule: "never" }, stored.version)).toMatchObject({
      ok: false,
      error: "invalid",
    });
    expect(h.updateIfUnchanged).not.toHaveBeenCalled();
  });
});
