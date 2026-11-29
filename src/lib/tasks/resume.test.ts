import { describe, expect, it, vi } from "vitest";
import type { TaskRun } from "@agentailor/agent-tasks";
import {
  ALREADY_RESUMING,
  NOT_MISSING_ACCESS,
  createResumer,
  prepareContinue,
  type ContinueDeps,
  type ResumeDeps,
} from "./resume";
import { ResumeRunRequest } from "@/app/api/tasks/runs/[id]/resume/schema";

const paused: TaskRun = {
  id: "run-1",
  taskName: "monthly-invoices",
  slot: new Date("2026-11-01T09:00:00Z"),
  trigger: "schedule",
  status: "paused",
  pauseReason: "approval",
  ref: "thread-1",
  startedAt: new Date("2026-11-01T09:00:00Z"),
  attempts: 1,
};

const decisions = { decisions: { call_1: "allow" as const } };

/** A store with one row and a real compare-and-set, as the repository does it in SQL. */
function fakeDeps(run: TaskRun | null, overrides: Partial<ResumeDeps> = {}) {
  let status = run?.status;
  const execute = vi.fn(async () => {});
  const deps: ResumeDeps = {
    getRun: vi.fn(async () => (run ? { ...run, status: status! } : null)),
    prepare: vi.fn(async () => ({ ok: true as const, execute })),
    claim: vi.fn(async () => {
      if (status !== "paused") return false;
      status = "running";
      return true;
    }),
    onError: vi.fn(async () => {}),
    ...overrides,
  };
  return { deps, execute };
}

describe("createResumer", () => {
  it("validates, claims, then runs the resume detached", async () => {
    const { deps, execute } = fakeDeps(paused);
    const resumer = createResumer(deps);
    expect(await resumer.resume("run-1", decisions)).toEqual({ ok: true });
    await Promise.all(resumer.running());
    expect(deps.prepare).toHaveBeenCalledWith(paused, decisions);
    expect(deps.claim).toHaveBeenCalledWith("run-1");
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("lets only one of two concurrent resumes of the same pause start", async () => {
    const { deps, execute } = fakeDeps(paused);
    const resumer = createResumer(deps);
    const [a, b] = await Promise.all([
      resumer.resume("run-1", decisions),
      resumer.resume("run-1", decisions),
    ]);
    await Promise.all(resumer.running());
    const results = [a, b];
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({
      ok: false,
      code: "already_resuming",
      message: ALREADY_RESUMING,
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("refuses a second resume from another process: the claim decides", async () => {
    const { deps, execute } = fakeDeps(paused, { claim: vi.fn(async () => false) });
    const result = await createResumer(deps).resume("run-1", decisions);
    expect(result).toMatchObject({ ok: false, code: "already_resuming" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses a run that isn't paused, without preparing anything", async () => {
    for (const status of ["done", "failed"] as const) {
      const { deps } = fakeDeps({ ...paused, status });
      const result = await createResumer(deps).resume("run-1", decisions);
      expect(result).toMatchObject({ ok: false, code: "not_paused" });
      expect(deps.prepare).not.toHaveBeenCalled();
    }
    const { deps } = fakeDeps({ ...paused, status: "running" });
    expect(await createResumer(deps).resume("run-1", decisions)).toMatchObject({
      code: "already_resuming",
    });
  });

  it("refuses an unknown run and a paused run with no thread", async () => {
    expect(await createResumer(fakeDeps(null).deps).resume("x", decisions)).toMatchObject({
      code: "not_found",
    });
    const { ref: _ref, ...noThread } = paused;
    void _ref;
    expect(await createResumer(fakeDeps(noThread).deps).resume("run-1", decisions)).toMatchObject({
      code: "not_paused",
    });
  });

  it("a refused answer claims nothing, so the run stays paused", async () => {
    const { deps, execute } = fakeDeps(paused, {
      prepare: vi.fn(async () => ({ ok: false as const, error: "missing: call_2" })),
    });
    const result = await createResumer(deps).resume("run-1", decisions);
    expect(result).toEqual({ ok: false, code: "refused", message: "missing: call_2" });
    expect(deps.claim).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it("records a resume that throws, after the request has returned", async () => {
    const boom = new Error("model down");
    const { deps } = fakeDeps(paused, {
      prepare: vi.fn(async () => ({
        ok: true as const,
        execute: async () => {
          throw boom;
        },
      })),
    });
    const resumer = createResumer(deps);
    expect(await resumer.resume("run-1", decisions)).toEqual({ ok: true });
    await Promise.all(resumer.running());
    expect(deps.onError).toHaveBeenCalledWith(paused, boom);
    expect(resumer.running()).toHaveLength(0);
  });
});

describe("Continue on a run paused as missing access", () => {
  const { ref: _ref, ...beforeStart } = { ...paused, pauseReason: "missing_access" };
  void _ref;
  const mail = { server: "mail", serverId: "id-mail", problem: "sign_in" as const };
  const task = { name: "monthly-invoices", description: "", schedule: "0 9 1 * *", brief: "" };

  function continueDeps(stillMissing: (typeof mail)[] = []) {
    const deps: ContinueDeps = {
      task: vi.fn(() => task),
      recorded: vi.fn(async () => [mail]),
      recheck: vi.fn(async () => stillMissing),
      run: vi.fn(async () => {}),
    };
    return deps;
  }

  it("starts a run that paused before it had a thread", async () => {
    const access = continueDeps();
    const { deps } = fakeDeps(beforeStart, { prepare: (run) => prepareContinue(run, access) });
    const resumer = createResumer(deps);
    expect(await resumer.resume("run-1", { continue: true })).toEqual({ ok: true });
    await Promise.all(resumer.running());
    expect(access.recheck).toHaveBeenCalledWith(task, [mail]);
    expect(access.run).toHaveBeenCalledWith(beforeStart, task);
  });

  it("refuses while access is still missing, naming it, and claims nothing", async () => {
    const access = continueDeps([mail]);
    const { deps } = fakeDeps(beforeStart, { prepare: (run) => prepareContinue(run, access) });
    const result = await createResumer(deps).resume("run-1", { continue: true });
    expect(result).toMatchObject({ ok: false, code: "access_missing" });
    expect(!result.ok && result.message).toContain("mail needs sign-in");
    expect(deps.claim).not.toHaveBeenCalled();
    expect(access.run).not.toHaveBeenCalled();
  });

  it("refuses a run paused on something else: a grant or a click never answers it", async () => {
    for (const pauseReason of ["approval", "server_request"]) {
      const access = continueDeps();
      expect(await prepareContinue({ ...paused, pauseReason }, access)).toEqual({
        ok: false,
        error: NOT_MISSING_ACCESS,
      });
      expect(access.recheck).not.toHaveBeenCalled();
    }
  });

  it("refuses when the task's file is gone", async () => {
    const access = { ...continueDeps(), task: () => undefined };
    expect(await prepareContinue(beforeStart, access)).toMatchObject({ ok: false });
  });

  it("refuses approvals on a run with no thread", async () => {
    const { deps } = fakeDeps(beforeStart);
    expect(await createResumer(deps).resume("run-1", decisions)).toMatchObject({
      code: "not_paused",
    });
  });
});

describe("ResumeRunRequest", () => {
  it("takes decisions or answers, never both and never neither", () => {
    const answers = { answers: { "int-1": { q: { action: "decline" } } } };
    expect(ResumeRunRequest.safeParse(decisions).success).toBe(true);
    expect(ResumeRunRequest.safeParse(answers).success).toBe(true);
    expect(ResumeRunRequest.safeParse({ ...decisions, ...answers }).success).toBe(false);
    expect(ResumeRunRequest.safeParse({}).success).toBe(false);
    expect(ResumeRunRequest.safeParse({ decisions: {} }).success).toBe(false);
    expect(ResumeRunRequest.safeParse({ decisions: { call_1: "maybe" } }).success).toBe(false);
    expect(ResumeRunRequest.safeParse({ continue: true }).success).toBe(true);
    expect(ResumeRunRequest.safeParse({ continue: false }).success).toBe(false);
    expect(ResumeRunRequest.safeParse({ continue: true, ...decisions }).success).toBe(false);
  });

  it("can't carry grants", () => {
    expect(ResumeRunRequest.safeParse({ ...decisions, preApprovedTools: ["x"] }).success).toBe(
      false,
    );
  });
});
