import {
  DEFAULT_TASK_POLICY,
  allowedFrom,
  toStatusWrite,
  type TaskDefinition,
  type TaskRun,
} from "@agentailor/agent-tasks";
import type { Command } from "@langchain/langgraph";
import { ensureAgent } from "@/lib/agent";
import * as taskRepo from "@/lib/repositories/taskRepository";
import * as threadRepo from "@/lib/repositories/threadRepository";
import { ELICITATION_OUTCOMES_KEY } from "@/lib/agent/elicitationNotes";
import type { ElicitationAction } from "@/lib/mcp/elicitation";
import { GenAiTracer } from "@/lib/tracing/genAiTracer";
import { tracingEnabled } from "@/lib/tracing/config";
import { buildElicitationResume, buildResumeCommand } from "@/services/resumeInputs";
import { recordRunError } from "@/services/agentService";
import { executeTask, grantsForThread, policyFor, syncTaskRun } from "./scheduler";
import { permanentFailureOf } from "./outcome";
import { recheckRunAccess } from "./accessCheck";
import { getTask } from "./registry";
import { createResumer, prepareContinue, type ResumeDeps } from "./resume";

/**
 * A paused task run resumed by the server, not by a browser tab: the run page posts the owner's
 * decisions, and the turn runs here until the run pauses again or ends. SERVER ONLY.
 * See docs/TASKS.md.
 */

/** Continue: the run goes through the task executor, as the scheduler runs it. */
async function continueRun(run: TaskRun, task: TaskDefinition): Promise<void> {
  const { timeoutMs } = await policyFor(run.taskName);
  const outcome = await executeTask(task, run, {
    attachRef: (ref) => taskRepo.attachRef(run.id, ref),
    signal: AbortSignal.timeout(timeoutMs ?? DEFAULT_TASK_POLICY.timeoutMs),
    attempt: run.attempts,
    ...(run.ref ? { previousRef: run.ref } : {}),
  });
  await taskRepo.updateStatus(
    run.id,
    allowedFrom(outcome.status),
    toStatusWrite(outcome, new Date()),
  );
}

const deps: ResumeDeps = {
  getRun: taskRepo.getRun,
  claim: (runId) => taskRepo.claimResume(runId, new Date()),

  async prepare(run, input) {
    if ("continue" in input) {
      return prepareContinue(run, {
        task: getTask,
        recorded: taskRepo.getRunMissingAccess,
        recheck: recheckRunAccess,
        run: continueRun,
      });
    }
    if (!run.ref) return { ok: false, error: "This run has no transcript to resume." };
    const threadId = run.ref;
    // The run's own grants, fixed when it started; never from the request.
    const agent = await ensureAgent({
      preApprovedTools: await grantsForThread(threadId),
      recordWritesFor: run.id,
      pauseOnMissingAccess: true,
    });

    let command: Command;
    let outcomes: Record<string, ElicitationAction> = {};
    if ("answers" in input) {
      const built = await buildElicitationResume(agent, threadId, input.answers);
      if (!built.ok) return built;
      command = built.command;
      outcomes = built.outcomes;
    } else {
      const built = await buildResumeCommand(agent, threadId, input.decisions);
      if (!built.ok) return built;
      command = built.command;
    }

    const { timeoutMs } = await policyFor(run.taskName);
    return {
      ok: true,
      execute: async () => {
        await threadRepo.clearRunError(threadId);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await agent.invoke(command as any, {
          configurable: { thread_id: threadId, [ELICITATION_OUTCOMES_KEY]: outcomes },
          signal: AbortSignal.timeout(timeoutMs ?? DEFAULT_TASK_POLICY.timeoutMs),
          ...(tracingEnabled() ? { callbacks: [new GenAiTracer()] } : {}),
        });
        await syncTaskRun(agent, threadId);
      },
    };
  },

  async onError(run, error) {
    // Continue may have started the run's thread after `run` was read.
    const ref = run.ref ?? (await taskRepo.getRun(run.id))?.ref;
    const permanent = permanentFailureOf(error);
    const described = ref
      ? await recordRunError(ref, error)
      : { message: error instanceof Error ? error.message : String(error) };
    const message = permanent?.status === "failed" ? permanent.error : described.message;
    await taskRepo.updateStatus(
      run.id,
      ["running"],
      toStatusWrite({ status: "failed", error: message }, new Date()),
    );
  },
};

// One per process, like the scheduler: route bundles would otherwise each get their own.
const GLOBAL_KEY = Symbol.for("cameron.runResumer");
type WithResumer = typeof globalThis & { [GLOBAL_KEY]?: ReturnType<typeof createResumer> };

export function getResumer() {
  const g = globalThis as WithResumer;
  g[GLOBAL_KEY] ??= createResumer(deps);
  return g[GLOBAL_KEY];
}
