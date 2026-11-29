import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecutionContext, TaskDefinition, TaskRun } from "@agentailor/agent-tasks";

const mocks = vi.hoisted(() => ({
  ensureAgent: vi.fn(),
  checkTaskAccess: vi.fn(),
  setRunMissingAccess: vi.fn(),
  createThread: vi.fn(),
}));

vi.mock("@/lib/agent", () => ({ ensureAgent: mocks.ensureAgent }));
vi.mock("./accessCheck", () => ({
  checkTaskAccess: mocks.checkTaskAccess,
  describePaused: async (e: unknown) => e,
}));
vi.mock("@/lib/repositories/taskRepository", () => ({
  getRunGrants: async () => [],
  setRunGrants: async () => {},
  setRunMissingAccess: mocks.setRunMissingAccess,
  setRunSummary: async () => {},
}));
vi.mock("@/lib/repositories/threadRepository", () => ({
  create: mocks.createThread,
  getById: async () => null,
}));
vi.mock("@/lib/repositories/toolGrantRepository", () => ({ listTools: async () => [] }));
vi.mock("./registry", () => ({ defaultTimezone: () => "UTC", listTasks: () => [] }));
vi.mock("./settings", () => ({ readGlobalLimits: async () => ({}) }));

import { executeTask } from "./scheduler";

const task: TaskDefinition = {
  name: "monthly-invoices",
  description: "",
  schedule: "0 9 1 * *",
  tools: ["mail_search"],
  brief: "Log last month's invoices.",
};
const run: TaskRun = {
  id: "run-1",
  taskName: task.name,
  slot: new Date("2026-11-01T09:00:00Z"),
  trigger: "manual",
  status: "running",
  startedAt: new Date("2026-11-01T09:00:00Z"),
  attempts: 1,
};
const ctx: ExecutionContext = {
  attachRef: vi.fn(async () => {}),
  signal: new AbortController().signal,
  attempt: 1,
};

beforeEach(() => vi.clearAllMocks());

describe("executeTask before the run", () => {
  it("pauses as missing access without building the agent or creating a thread", async () => {
    const mail = { server: "mail", serverId: "id-mail", problem: "sign_in" };
    mocks.checkTaskAccess.mockResolvedValue([mail]);
    expect(await executeTask(task, run, ctx)).toEqual({
      status: "paused",
      reason: "missing_access",
    });
    expect(mocks.setRunMissingAccess).toHaveBeenCalledWith("run-1", [mail]);
    expect(mocks.ensureAgent).not.toHaveBeenCalled();
    expect(mocks.createThread).not.toHaveBeenCalled();
    expect(ctx.attachRef).not.toHaveBeenCalled();
  });

  it("builds the agent with the mid-run pause on, when access is fine", async () => {
    mocks.checkTaskAccess.mockResolvedValue([]);
    const state = { values: { messages: [{ type: "ai", content: "Done." }] }, tasks: [] };
    mocks.ensureAgent.mockResolvedValue({
      invoke: vi.fn(async () => {}),
      graph: { getState: vi.fn(async () => state) },
    });
    expect(await executeTask(task, run, ctx)).toEqual({ status: "done" });
    expect(mocks.ensureAgent).toHaveBeenCalledWith(
      expect.objectContaining({ pauseOnMissingAccess: true, recordWritesFor: "run-1" }),
    );
    expect(mocks.setRunMissingAccess).toHaveBeenCalledWith("run-1", null);
  });
});
