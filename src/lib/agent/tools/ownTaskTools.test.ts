import { beforeEach, describe, expect, it, vi } from "vitest";
import { callTool } from "./testing";

const h = vi.hoisted(() => ({
  listTasks: vi.fn(),
  getTask: vi.fn(),
  listSettings: vi.fn(),
  validateDraft: vi.fn(),
  createOwnTask: vi.fn(),
  updateOwnTask: vi.fn(),
}));

vi.mock("@/lib/tasks/registry", () => ({
  listTasks: h.listTasks,
  getTask: h.getTask,
  defaultTimezone: async () => "Europe/Paris",
}));
vi.mock("@/lib/repositories/taskRepository", () => ({ listSettings: h.listSettings }));
vi.mock("@/lib/tasks/validateDraft", () => ({ validateDraft: h.validateDraft }));
vi.mock("@/lib/tasks/ownTasks", () => ({
  createOwnTask: h.createOwnTask,
  updateOwnTask: h.updateOwnTask,
}));

const { listTasksTool, loadTaskTool, validateTaskTool, createTaskTool, updateTaskTool } =
  await import("./ownTaskTools");

const draft = {
  name: "monthly-dining",
  description: "Report last month's dining.",
  schedule: "0 9 1 * *",
  tools: ["run_sql"],
  brief: "Report the total.",
};

const task = { ...draft, origin: "own" };

beforeEach(() => {
  vi.resetAllMocks();
  h.listTasks.mockResolvedValue([task]);
  h.listSettings.mockResolvedValue([]);
});

describe("list_tasks", () => {
  it("lists tasks without their briefs, with whether each is on", async () => {
    const res = await callTool(listTasksTool);
    expect(res.tasks[0]).toMatchObject({
      name: "monthly-dining",
      origin: "own",
      enabled: false,
      timezone: "Europe/Paris",
      nextRun: null,
    });
    expect(res.tasks[0]).not.toHaveProperty("brief");
  });

  it("reports on with its next run, and off with none: off never runs by itself", async () => {
    h.listSettings.mockResolvedValue([{ taskName: "monthly-dining", enabled: true }]);
    h.listTasks.mockResolvedValue([task, { ...task, name: "other" }]);
    const { tasks } = await callTool(listTasksTool);
    expect(tasks[0]).toMatchObject({ enabled: true, nextRun: expect.stringMatching(/, 09:00$/) });
    expect(tasks[1]).toMatchObject({ enabled: false, nextRun: null });
  });
});

describe("load_task", () => {
  it("returns one task in full", async () => {
    h.getTask.mockResolvedValue(task);
    expect(await callTool(loadTaskTool, { name: "monthly-dining" })).toMatchObject({
      ok: true,
      task: { brief: "Report the total." },
    });
  });

  it("names the real tasks for an unknown name", async () => {
    h.getTask.mockResolvedValue(undefined);
    expect(await callTool(loadTaskTool, { name: "dining" })).toMatchObject({
      ok: false,
      error: "unknown_task",
      availableTasks: ["monthly-dining"],
    });
  });
});

describe("validate_task → create_task", () => {
  const passing = {
    ok: true,
    problems: [],
    nextRuns: ["Friday 1 January 2027, 09:00"],
    timezone: { name: "Europe/Paris", isOwners: true },
    tools: [],
    suggestedGrants: [],
  };

  it("refuses to create what wasn't validated with the same arguments", async () => {
    expect(await callTool(createTaskTool, { ...draft, name: "never-validated" })).toMatchObject({
      ok: false,
      error: "validation_required",
    });
    expect(h.createOwnTask).not.toHaveBeenCalled();
  });

  it("creates a validated task, off, matching despite spacing or tool order", async () => {
    h.validateDraft.mockResolvedValue(passing);
    expect(await callTool(validateTaskTool, draft)).toMatchObject({ validated: true });
    h.createOwnTask.mockResolvedValue({ ok: true, task: { name: "monthly-dining" } });

    const res = await callTool(createTaskTool, { ...draft, brief: " Report the total. " });

    expect(res).toEqual({ ok: true, name: "monthly-dining", enabled: false });
  });

  it("doesn't count a failed validation, and reports the problems", async () => {
    h.validateDraft.mockResolvedValue({
      ...passing,
      ok: false,
      problems: [{ field: "schedule", message: "Not a cron." }],
      nextRuns: [],
    });
    const other = { ...draft, name: "bad-schedule", schedule: "monthly" };
    expect(await callTool(validateTaskTool, other)).toMatchObject({
      validated: false,
      problems: [{ field: "schedule" }],
    });
    expect(await callTool(createTaskTool, other)).toMatchObject({ error: "validation_required" });
  });

  it("refuses with the problems when creation finds one since validating", async () => {
    const late = { ...draft, name: "taken-since" };
    h.validateDraft.mockResolvedValue(passing);
    await callTool(validateTaskTool, late);
    h.createOwnTask.mockResolvedValue({
      ok: false,
      problems: [{ field: "name", message: 'You already have a task named "taken-since".' }],
    });
    expect(await callTool(createTaskTool, late)).toMatchObject({
      ok: false,
      error: "invalid_task",
      problems: [{ field: "name" }],
    });
  });
});

describe("validate_task → update_task", () => {
  const version = "2026-12-01 10:00:00.000";
  const editPassing = {
    ok: true,
    problems: [],
    nextRuns: ["Monday 7 December 2026, 09:00"],
    timezone: { name: "Europe/Paris", isOwners: true },
    tools: [],
    suggestedGrants: [],
    edit: {
      version,
      changes: { schedule: { from: "0 9 1 * *", to: "0 9 * * 1" } },
      removesGrants: ["run_sql"],
    },
  };
  const change = { ...draft, name: "weekly-dining", schedule: "0 9 * * 1" };

  it("reports a change with what changes and the grants it removes, never the version", async () => {
    h.validateDraft.mockResolvedValue(editPassing);
    const res = await callTool(validateTaskTool, change);
    expect(res).toMatchObject({
      validated: true,
      edit: true,
      changes: { schedule: { to: "0 9 * * 1" } },
      removesGrants: ["run_sql"],
    });
    expect(JSON.stringify(res)).not.toContain(version);
  });

  it("changes a validated task at the version it was validated against", async () => {
    h.validateDraft.mockResolvedValue(editPassing);
    await callTool(validateTaskTool, change);
    h.updateOwnTask.mockResolvedValue({
      ok: true,
      task: { name: "weekly-dining" },
      removedGrants: ["run_sql"],
    });
    expect(await callTool(updateTaskTool, change)).toEqual({
      ok: true,
      name: "weekly-dining",
      removedGrants: ["run_sql"],
    });
    expect(h.updateOwnTask).toHaveBeenCalledWith(expect.objectContaining(change), version);
  });

  it("won't create what was validated as a change", async () => {
    const other = { ...change, name: "weekly-dining-2" };
    h.validateDraft.mockResolvedValue(editPassing);
    await callTool(validateTaskTool, other);
    expect(await callTool(createTaskTool, other)).toMatchObject({
      ok: false,
      error: "is_a_change",
    });
    expect(h.createOwnTask).not.toHaveBeenCalled();
  });

  it("won't change what was validated as a new task, or not validated", async () => {
    const fresh = { ...change, name: "brand-new" };
    h.validateDraft.mockResolvedValue({ ...editPassing, edit: undefined });
    await callTool(validateTaskTool, fresh);
    expect(await callTool(updateTaskTool, fresh)).toMatchObject({ error: "validation_required" });
    expect(await callTool(updateTaskTool, { ...change, name: "never-seen" })).toMatchObject({
      error: "validation_required",
    });
    expect(h.updateOwnTask).not.toHaveBeenCalled();
  });

  it("returns stale, invalid_task and unknown_task as the update reports them", async () => {
    const edited = { ...change, name: "edited-since" };
    h.validateDraft.mockResolvedValue(editPassing);
    await callTool(validateTaskTool, edited);
    h.updateOwnTask.mockResolvedValueOnce({ ok: false, error: "stale" });
    expect(await callTool(updateTaskTool, edited)).toMatchObject({
      error: "stale",
      message: expect.stringMatching(/load_task/),
    });
    h.updateOwnTask.mockResolvedValueOnce({
      ok: false,
      error: "invalid",
      problems: [{ field: "task", message: "Nothing changes." }],
    });
    expect(await callTool(updateTaskTool, edited)).toMatchObject({
      error: "invalid_task",
      problems: [{ field: "task" }],
    });
    h.updateOwnTask.mockResolvedValueOnce({ ok: false, error: "not_found" });
    expect(await callTool(updateTaskTool, edited)).toMatchObject({ error: "unknown_task" });
  });
});
