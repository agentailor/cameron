import { DEFAULT_TASK_POLICY, toStatusWrite } from "@agentailor/agent-tasks";
import type { Command } from "@langchain/langgraph";
import { ensureAgent } from "@/lib/agent";
import * as taskRepo from "@/lib/repositories/taskRepository";
import type { AppRun } from "@/lib/repositories/taskRepository";
import * as threadRepo from "@/lib/repositories/threadRepository";
import { ELICITATION_OUTCOMES_KEY } from "@/lib/agent/elicitationNotes";
import type { ElicitationAction } from "@/lib/mcp/elicitation";
import { GenAiTracer } from "@/lib/tracing/genAiTracer";
import { tracingEnabled } from "@/lib/tracing/config";
import { buildAnswersResume, buildResumeCommand } from "@/services/resumeInputs";
import { recordRunError } from "@/services/agentService";
import { grantsForThread, policyForRun, syncTaskRun } from "./scheduler";
import { permanentFailureOf } from "./outcome";
import { createResumer, type ResumeDeps } from "./resume";

/**
 * A paused task run resumed by the server, not by a browser tab: the run page posts the owner's
 * decisions, and the turn runs here until the run pauses again or ends. SERVER ONLY.
 * See docs/TASKS.md.
 */

const deps: ResumeDeps = {
  getRun: taskRepo.getRun,
  claim: (runId) => taskRepo.claimResume(runId, new Date()),

  async prepare(run, input) {
    const threadId = run.ref;
    // getRun is taskRepo.getRun, so the run carries its source.
    const sourced = run as typeof run & Pick<AppRun, "sourceKind">;
    // The run's own grants, fixed when it started; never from the request. The same tools as
    // the run had, or a paused `ask_owner` call couldn't resume.
    const agent = await ensureAgent({
      preApprovedTools: await grantsForThread(threadId),
      recordWritesFor: run.id,
      askOwner: sourced.sourceKind === "task",
    });

    let command: Command;
    let outcomes: Record<string, ElicitationAction> = {};
    if ("decisions" in input) {
      const built = await buildResumeCommand(agent, threadId, input.decisions);
      if (!built.ok) return built;
      command = built.command;
    } else {
      const built = await buildAnswersResume(agent, threadId, input);
      if (!built.ok) return built;
      command = built.command;
      outcomes = built.outcomes;
    }

    const { timeoutMs } = await policyForRun(sourced);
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
    const described = await recordRunError(run.ref, error);
    const permanent = permanentFailureOf(error);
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
