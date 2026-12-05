import type { TaskRun } from "@agentailor/agent-tasks";
import type { ApprovalDecision } from "@/types/message";
import type { ElicitationAnswers } from "@/lib/mcp/elicitation";
import type { QuestionAnswers } from "@/lib/questions/ownerQuestion";
import type { ApprovalActor } from "@/lib/security/approvalLog";

/**
 * Resuming a paused task run from its run page, owned by the server: validate, claim, then run
 * detached from the request. No I/O of its own (the caller passes it in), so the guards test
 * without a database. See docs/TASKS.md.
 */

/**
 * The owner's answer to what the run is paused on: approvals, or answers (a server's questions,
 * Cameron's `ask_owner` questions, or both). Never approvals and answers together. `alwaysAllow`
 * names approved tools to grant the task, from this run on.
 */
export type ResumeInput =
  | { decisions: Record<string, ApprovalDecision>; alwaysAllow?: string[] }
  | { answers?: ElicitationAnswers; questions?: QuestionAnswers };

export type ResumeRefusalCode = "not_found" | "not_paused" | "already_resuming" | "refused";

export type ResumeResult = { ok: true } | { ok: false; code: ResumeRefusalCode; message: string };

/** What a validated resume runs; `prepare` builds it before anything is claimed. */
export type PreparedResume =
  | { ok: true; execute: () => Promise<void> }
  | { ok: false; error: string };

export interface ResumeDeps {
  getRun(runId: string): Promise<TaskRun | null>;
  /** Checks the input against what the run's thread is paused on; refuses on any doubt. */
  prepare(
    run: TaskRun & { ref: string },
    input: ResumeInput,
    actor?: ApprovalActor,
  ): Promise<PreparedResume>;
  /** `paused` -> `running`, compare-and-set: false when another resume took it first. */
  claim(runId: string): Promise<boolean>;
  /** The detached run threw: record it on the run and its thread. */
  onError(run: TaskRun & { ref: string }, error: unknown): Promise<void>;
}

export const ALREADY_RESUMING =
  "This run is already being resumed (from another tab or a second click). Nothing was sent twice.";

export function createResumer(deps: ResumeDeps) {
  const inFlight = new Map<string, Promise<void>>();

  async function resume(
    runId: string,
    input: ResumeInput,
    actor?: ApprovalActor,
  ): Promise<ResumeResult> {
    if (inFlight.has(runId))
      return { ok: false, code: "already_resuming", message: ALREADY_RESUMING };
    const run = await deps.getRun(runId);
    if (!run) return { ok: false, code: "not_found", message: "Run not found." };
    if (run.status === "running") {
      return { ok: false, code: "already_resuming", message: "This run is already running." };
    }
    if (run.status !== "paused" || !run.ref) {
      return { ok: false, code: "not_paused", message: "This run isn't waiting for you." };
    }
    const target = run as TaskRun & { ref: string };

    // Validated before the claim, so a refused answer leaves the run paused and untouched.
    const prepared = await deps.prepare(target, input, actor);
    if (!prepared.ok) return { ok: false, code: "refused", message: prepared.error };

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
