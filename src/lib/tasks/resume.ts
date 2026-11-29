import type { TaskDefinition, TaskRun } from "@agentailor/agent-tasks";
import { MISSING_ACCESS, describeAll, type MissingAccess } from "./missingAccess";
import type { ApprovalDecision } from "@/types/message";
import type { ElicitationAnswers } from "@/lib/mcp/elicitation";

/**
 * Resuming a paused task run from its run page, owned by the server: validate, claim, then run
 * detached from the request. No I/O of its own (the caller passes it in), so the guards test
 * without a database. See docs/TASKS.md.
 */

/**
 * The owner's answer to what the run is paused on: approvals, a server's question, or Continue
 * once the access it was missing is fixed. Never more than one.
 */
export type ResumeInput =
  | { decisions: Record<string, ApprovalDecision> }
  | { answers: ElicitationAnswers }
  | { continue: true };

export type ResumeRefusalCode =
  | "not_found"
  | "not_paused"
  | "already_resuming"
  | "refused"
  /** Continue while a server the run needs still can't be used. */
  | "access_missing";

export type ResumeResult = { ok: true } | { ok: false; code: ResumeRefusalCode; message: string };

/** What a validated resume runs; `prepare` builds it before anything is claimed. */
export type PreparedResume =
  | { ok: true; execute: () => Promise<void> }
  | { ok: false; error: string; code?: "refused" | "access_missing" };

export interface ResumeDeps {
  getRun(runId: string): Promise<TaskRun | null>;
  /**
   * Checks the input against what the run is paused on; refuses on any doubt. `ref` is absent
   * only for Continue on a run that paused before it started.
   */
  prepare(run: TaskRun, input: ResumeInput): Promise<PreparedResume>;
  /** `paused` -> `running`, compare-and-set: false when another resume took it first. */
  claim(runId: string): Promise<boolean>;
  /** The detached run threw: record it on the run and its thread. */
  onError(run: TaskRun, error: unknown): Promise<void>;
}

export const ALREADY_RESUMING =
  "This run is already being resumed (from another tab or a second click). Nothing was sent twice.";

export function createResumer(deps: ResumeDeps) {
  const inFlight = new Map<string, Promise<void>>();

  async function resume(runId: string, input: ResumeInput): Promise<ResumeResult> {
    if (inFlight.has(runId))
      return { ok: false, code: "already_resuming", message: ALREADY_RESUMING };
    const run = await deps.getRun(runId);
    if (!run) return { ok: false, code: "not_found", message: "Run not found." };
    if (run.status === "running") {
      return { ok: false, code: "already_resuming", message: "This run is already running." };
    }
    // A run paused before it started has no thread: only Continue can start it.
    if (run.status !== "paused" || (!run.ref && !("continue" in input))) {
      return { ok: false, code: "not_paused", message: "This run isn't waiting for you." };
    }
    const target = run;

    // Validated before the claim, so a refused answer leaves the run paused and untouched.
    const prepared = await deps.prepare(target, input);
    if (!prepared.ok) {
      return { ok: false, code: prepared.code ?? "refused", message: prepared.error };
    }

    // The database decides between two resumes of the same pause; only one gets past this.
    if (!(await deps.claim(runId))) {
      return { ok: false, code: "already_resuming", message: ALREADY_RESUMING };
    }

    const job = prepared
      .execute()
      .catch((error) => deps.onError(target, error))
      .catch((error) =>
        console.error(`[tasks] could not record the failed resume of ${runId}:`, error),
      )
      .finally(() => inFlight.delete(runId));
    inFlight.set(runId, job);
    return { ok: true };
  }

  return {
    resume,
    /** Resumes still running in this process. */
    running: () => [...inFlight.values()],
  };
}

export interface ContinueDeps {
  task(name: string): TaskDefinition | null | undefined;
  /** What the run recorded when it paused. */
  recorded(runId: string): Promise<MissingAccess[] | null>;
  /** The recorded servers and the task's own, checked again now; the unusable ones. */
  recheck(task: TaskDefinition, recorded: MissingAccess[]): Promise<MissingAccess[]>;
  /** Runs the task as a run does: from the start, or from its checkpoint. */
  run(run: TaskRun, task: TaskDefinition): Promise<void>;
}

export const NOT_MISSING_ACCESS =
  "This run isn't waiting on access to a server: answer what it is waiting on instead.";

export const stillMissing = (missing: readonly MissingAccess[]) =>
  `Still can't continue: ${describeAll(missing)}. Fix it on the Connections page, then Continue.`;

/**
 * Continue on a run paused as missing access: refused while anything it needs still can't be
 * used, so nothing is claimed. A run that paused before it started starts normally; one that
 * paused mid-run continues from its checkpoint, re-running the calls that paused.
 */
export async function prepareContinue(run: TaskRun, deps: ContinueDeps): Promise<PreparedResume> {
  if (run.pauseReason !== MISSING_ACCESS) return { ok: false, error: NOT_MISSING_ACCESS };
  const task = deps.task(run.taskName);
  if (!task) return { ok: false, error: "The task's file is gone, so the run can't continue." };
  const missing = await deps.recheck(task, (await deps.recorded(run.id)) ?? []);
  if (missing.length > 0) {
    return { ok: false, code: "access_missing", error: stillMissing(missing) };
  }
  return { ok: true, execute: () => deps.run(run, task) };
}
