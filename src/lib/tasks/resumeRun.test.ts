import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AIMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { CAMERON_RELEASE } from "@/lib/version";

const h = vi.hoisted(() => ({
  ensureAgent: vi.fn(),
  invoke: vi.fn(),
  release: vi.fn(),
  addGrants: vi.fn(),
  setRunGrants: vi.fn(),
  claimResume: vi.fn(),
  recordRunModel: vi.fn(),
}));
vi.mock("@/lib/agent", () => ({ ensureAgent: h.ensureAgent }));
vi.mock("@/lib/agent/memory", () => ({ getCheckpointRelease: h.release }));
vi.mock("@/lib/repositories/taskRepository", () => ({
  getRun: async (id: string) => ({
    id,
    ref: "thread-1",
    status: "paused",
    sourceKind: "task",
    taskName: "weekly-digest",
  }),
  claimResume: h.claimResume,
  setRunGrants: h.setRunGrants,
  updateStatus: vi.fn(),
}));
vi.mock("@/lib/repositories/threadRepository", () => ({ clearRunError: vi.fn() }));
vi.mock("@/lib/repositories/toolGrantRepository", () => ({
  listGrants: async () => [],
  addGrants: h.addGrants,
}));
vi.mock("@/lib/security/approvalLog", () => ({ logApprovalDecisions: vi.fn() }));
vi.mock("@/services/agentService", () => ({ recordRunError: vi.fn() }));
vi.mock("./scheduler", () => ({
  grantsForThread: async () => [],
  policyForRun: async () => ({}),
  recordRunModel: h.recordRunModel,
  syncTaskRun: vi.fn(),
}));
vi.mock("./toolInfo", () => ({ listServerTools: async () => [] }));

const { getResumer } = await import("./resumeRun");

const logExpense = tool(async () => "ok", {
  name: "log_expense",
  description: "Log",
  schema: z.object({ amount: z.number() }),
});

/** An agent paused on `log_expense` with these arguments. */
function pausedWith(args: Record<string, unknown>) {
  const call = { id: "c1", name: "log_expense", args };
  h.ensureAgent.mockResolvedValue({
    options: { tools: [logExpense] },
    invoke: h.invoke,
    graph: {
      getState: async () => ({
        tasks: [{ interrupts: [{ value: { actionRequests: [{ name: call.name, args }] } }] }],
        values: { messages: [new AIMessage({ content: "", tool_calls: [call] })] },
      }),
    },
  });
}

let runs = 0;
async function approveAlways() {
  const resumer = getResumer();
  const result = await resumer.resume(`run-${++runs}`, {
    decisions: { c1: "allow" },
    alwaysAllow: ["log_expense"],
  });
  await Promise.all(resumer.running());
  return result;
}
const decisionSent = () => h.invoke.mock.calls[0][0].resume.decisions[0].type;
const grantsOfResumedAgent = () => h.ensureAgent.mock.lastCall![0].preApprovedTools;

beforeEach(() => {
  h.claimResume.mockResolvedValue(true);
  h.release.mockResolvedValue("0.0.1");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("resuming a task run with Always allow", () => {
  it("grants the tool and runs the call when it still fits", async () => {
    pausedWith({ amount: 5 });
    expect(await approveAlways()).toEqual({ ok: true });
    expect(decisionSent()).toBe("approve");
    expect(grantsOfResumedAgent()).toEqual(["log_expense"]);
    expect(h.addGrants).toHaveBeenCalledOnce();
  });

  it("grants nothing when the call goes back, so its replacement is reviewed", async () => {
    pausedWith({ amount: 5, tip: 1 });
    expect(await approveAlways()).toEqual({ ok: true });
    expect(decisionSent()).toBe("reject");
    expect(grantsOfResumedAgent()).toEqual([]);
    expect(h.addGrants).not.toHaveBeenCalled();
    expect(h.setRunGrants).not.toHaveBeenCalled();
  });

  it("resumes nothing when the release can't be read", async () => {
    pausedWith({ amount: 5 });
    h.release.mockRejectedValue(new Error("db down"));
    expect(await approveAlways()).toMatchObject({ ok: false, code: "refused" });
    expect(h.claimResume).not.toHaveBeenCalled();
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it("doesn't check a pause from this release", async () => {
    pausedWith({ amount: 5, tip: 1 });
    h.release.mockResolvedValue(CAMERON_RELEASE);
    await approveAlways();
    expect(decisionSent()).toBe("approve");
  });
});
