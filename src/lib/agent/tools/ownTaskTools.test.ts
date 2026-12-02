import { beforeEach, describe, expect, it, vi } from "vitest";
import { callTool } from "./testing";

const h = vi.hoisted(() => ({
  listTasks: vi.fn(),
  getTask: vi.fn(),
  listSettings: vi.fn(),
  validateDraft: vi.fn(),
  createOwnTask: vi.fn(),
}));

vi.mock("@/lib/tasks/registry", () => ({
  listTasks: h.listTasks,
  getTask: h.getTask,
  defaultTimezone: async () => "Europe/Paris",
}));
vi.mock("@/lib/repositories/taskRepository", () => ({ listSettings: h.listSettings }));
vi.mock("@/lib/tasks/validateDraft", () => ({ validateDraft: h.validateDraft }));
vi.mock("@/lib/tasks/ownTasks", () => ({ createOwnTask: h.createOwnTask }));

const { listTasksTool, loadTaskTool, validateTaskTool, createTaskTool } =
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
  it("lists tasks without their briefs, with the next run and whether each is on", async () => {
    const res = await callTool(listTasksTool);
    expect(res.tasks[0]).toMatchObject({
      name: "monthly-dining",
      origin: "own",
      enabled: false,
      timezone: "Europe/Paris",
      nextRun: expect.stringMatching(/, 09:00$/),
    });
    expect(res.tasks[0]).not.toHaveProperty("brief");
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
