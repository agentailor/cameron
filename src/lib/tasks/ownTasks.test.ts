import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  get: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
  updateIfUnchanged: vi.fn(),
  removeWithRuns: vi.fn(),
  refresh: vi.fn(),
  findOpenRun: vi.fn(),
  listRunThreadIds: vi.fn(),
  listRunIds: vi.fn(),
  deleteCheckpoints: vi.fn(),
  fileKeysOfThread: vi.fn(),
  fileKeysOfRunWrites: vi.fn(),
  releaseFiles: vi.fn(),
}));

vi.mock("@/lib/repositories/ownTaskRepository", () => ({
  get: h.get,
  count: h.count,
  create: h.create,
  updateIfUnchanged: h.updateIfUnchanged,
  removeWithRuns: h.removeWithRuns,
}));
vi.mock("@/lib/repositories/taskRepository", () => ({
  findOpenRun: h.findOpenRun,
  listRunThreadIds: h.listRunThreadIds,
  listRunIds: h.listRunIds,
}));
vi.mock("@/lib/agent/memory", () => ({ deleteThreadCheckpoints: h.deleteCheckpoints }));
vi.mock("@/lib/storage/fileCleanup", () => ({
  fileKeysOfThread: h.fileKeysOfThread,
  fileKeysOfRunWrites: h.fileKeysOfRunWrites,
  releaseFiles: h.releaseFiles,
}));
vi.mock("./registry", () => ({
  isBuiltInName: (name: string) => name === "weekly-digest",
  refreshOwnTasks: h.refresh,
}));

const { ConflictError } = await import("@/lib/database/errors");
const {
  MAX_OWN_TASKS,
  checkNewTask,
  checkTaskChange,
  createOwnTask,
  deleteOwnTask,
  diffTask,
  editOwnTaskText,
  updateOwnTask,
} = await import("./ownTasks");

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

describe("editOwnTaskText", () => {
  it("changes the description and brief on the stored task, keeping the rest", async () => {
    h.get.mockResolvedValue(stored);
    h.updateIfUnchanged.mockResolvedValue({ status: "updated", removedGrants: [] });
    const text = { description: "Dining, monthly.", brief: "Report the total and the top 3." };
    expect(await editOwnTaskText("monthly-dining", text, stored.version)).toMatchObject({
      ok: true,
    });
    expect(h.updateIfUnchanged).toHaveBeenCalledWith(
      {
        name: "monthly-dining",
        schedule: stored.schedule,
        tools: stored.tools,
        ...text,
      },
      stored.version,
    );
  });

  it("refuses a built-in task, and a name that's gone", async () => {
    const text = { description: "x", brief: "y" };
    expect(await editOwnTaskText("weekly-digest", text, "v")).toEqual({
      ok: false,
      error: "built_in",
    });
    expect(await editOwnTaskText("gone", text, "v")).toEqual({ ok: false, error: "not_found" });
    expect(h.updateIfUnchanged).not.toHaveBeenCalled();
  });
});

describe("deleteOwnTask", () => {
  beforeEach(() => {
    h.get.mockResolvedValue(stored);
    h.findOpenRun.mockResolvedValue(null);
    h.listRunThreadIds.mockResolvedValue(["t1", "t2"]);
    h.listRunIds.mockResolvedValue(["r1", "r2"]);
    h.removeWithRuns.mockResolvedValue({ status: "deleted", runs: 2 });
    h.fileKeysOfThread.mockImplementation(async (id: string) => [`${id}-file.pdf`]);
    h.fileKeysOfRunWrites.mockResolvedValue(["write-file.png"]);
    h.releaseFiles.mockReset();
  });

  it("reads its runs' file keys before deleting, and releases them after", async () => {
    const order: string[] = [];
    h.fileKeysOfThread.mockImplementation(async (id: string) => {
      order.push(`read ${id}`);
      return [`${id}-file.pdf`];
    });
    h.deleteCheckpoints.mockImplementation(async (id: string) => void order.push(`delete ${id}`));
    h.releaseFiles.mockImplementation(() => void order.push("release"));
    await deleteOwnTask("monthly-dining");
    expect(h.fileKeysOfRunWrites).toHaveBeenCalledWith(["r1", "r2"]);
    expect(order).toEqual(["read t1", "read t2", "delete t1", "delete t2", "release"]);
    expect(h.releaseFiles.mock.calls[0][0]).toEqual([
      "write-file.png",
      "t1-file.pdf",
      "t2-file.pdf",
    ]);
  });

  it("releases no file when the delete is refused", async () => {
    h.removeWithRuns.mockResolvedValue({ status: "run_open", runId: "run-8" });
    await deleteOwnTask("monthly-dining");
    expect(h.releaseFiles).not.toHaveBeenCalled();
  });

  it("clears each run's checkpoints, then deletes the rest, then reloads the registry", async () => {
    const order: string[] = [];
    h.deleteCheckpoints.mockImplementation(async (id: string) => void order.push(id));
    h.removeWithRuns.mockImplementation(async () => {
      order.push("rows");
      return { status: "deleted", runs: 2 };
    });
    expect(await deleteOwnTask("monthly-dining")).toEqual({ ok: true, runs: 2 });
    expect(order).toEqual(["t1", "t2", "rows"]);
    expect(h.refresh).toHaveBeenCalled();
  });

  it("refuses while a run is open, touching nothing", async () => {
    h.findOpenRun.mockResolvedValue({ id: "run-7" });
    expect(await deleteOwnTask("monthly-dining")).toEqual({
      ok: false,
      error: "run_open",
      runId: "run-7",
    });
    expect(h.deleteCheckpoints).not.toHaveBeenCalled();
    expect(h.removeWithRuns).not.toHaveBeenCalled();
  });

  it("refuses when a run opened since the check (the locked re-check)", async () => {
    h.removeWithRuns.mockResolvedValue({ status: "run_open", runId: "run-8" });
    expect(await deleteOwnTask("monthly-dining")).toMatchObject({ error: "run_open" });
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it("refuses a built-in task and an unknown name", async () => {
    h.get.mockResolvedValue(null);
    expect(await deleteOwnTask("weekly-digest")).toEqual({ ok: false, error: "built_in" });
    expect(await deleteOwnTask("gone")).toEqual({ ok: false, error: "not_found" });
    expect(h.removeWithRuns).not.toHaveBeenCalled();
  });
});
