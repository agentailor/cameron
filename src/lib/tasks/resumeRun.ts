import { DEFAULT_TASK_POLICY, toStatusWrite } from "@agentailor/agent-tasks";
import type { Command } from "@langchain/langgraph";
import { ensureAgent } from "@/lib/agent";
import * as taskRepo from "@/lib/repositories/taskRepository";
import type { AppRun } from "@/lib/repositories/taskRepository";
import * as threadRepo from "@/lib/repositories/threadRepository";
import * as grantRepo from "@/lib/repositories/toolGrantRepository";
import { ALWAYS_ALLOW_KEY, type AlwaysAllowed } from "@/lib/agent/alwaysAllowNotes";
import { ELICITATION_OUTCOMES_KEY } from "@/lib/agent/elicitationNotes";
import type { ElicitationAction } from "@/lib/mcp/elicitation";
import { getCheckpointRelease } from "@/lib/agent/memory";
import { releaseChangeForApproval, releaseChangeOnResume } from "@/lib/agent/release";
import { GenAiTracer } from "@/lib/tracing/genAiTracer";
import { tracingEnabled } from "@/lib/tracing/config";
import { buildAnswersResume, buildResumeCommand } from "@/services/resumeInputs";
import { recordRunError } from "@/services/agentService";
import { grantsForThread, policyForRun, recordRunModel, syncTaskRun } from "./scheduler";
import { permanentFailureOf } from "./outcome";
import { createResumer, type ResumeDeps } from "./resume";
import { alwaysAllowRefusal, toGrantsView, withServers } from "./grantsView";
import { listServerTools } from "./toolInfo";
import { logApprovalDecisions } from "@/lib/security/approvalLog";
import { decisionOf } from "@/lib/agent/denyReason";

/**
 * A paused task run resumed by the server, not by a browser tab: the run page posts the owner's
 * decisions, and the turn runs here until the run pauses again or ends. SERVER ONLY.
 * See docs/TASKS.md.
 */

const deps: ResumeDeps = {
  getRun: taskRepo.getRun,
  claim: (runId) => taskRepo.claimResume(runId, new Date()),

  async prepare(run, input, actor) {
    const threadId = run.ref;
    // getRun is taskRepo.getRun, so the run carries its source.
    const sourced = run as typeof run & Pick<AppRun, "sourceKind">;
    // The run's own grants, fixed when it started, plus what the owner chose to always allow
    // (checked below, before anything runs). The same tools as the run had, or a paused
    // `ask_owner` call couldn't resume.
    const runGrants = await grantsForThread(threadId);
    let alwaysAllow = "decisions" in input ? [...new Set(input.alwaysAllow ?? [])] : [];
    const decidedIds = "decisions" in input ? Object.keys(input.decisions) : [];
    const buildAgent = () =>
      ensureAgent({
        preApprovedTools: [...new Set([...runGrants, ...alwaysAllow])],
        recordWrites: {
          origin: sourced.sourceKind === "channel" ? "email" : "task",
          runId: run.id,
          threadId,
        },
        // Only read for a tool just granted; a forged id matches no call and changes nothing.
        ...("decisions" in input && {
          approvedCallIds: Object.keys(input.decisions).filter(
            (id) => decisionOf(input.decisions[id]) === "allow",
          ),
        }),
        askOwner: sourced.sourceKind === "task" ? "task" : undefined,
      });

    let agent = await buildAgent();

    let command: Command;
    let outcomes: Record<string, ElicitationAction> = {};
    let grantAlways = async () => {};
    let logDecisions = async () => {};
    if ("decisions" in input) {
      const release = await releaseChangeForApproval(threadId, getCheckpointRelease);
      if (!release.ok) return release;
      const built = await buildResumeCommand(agent, threadId, input.decisions, release.change);
      if (!built.ok) return built;
      command = built.command;
      if (built.outdated && alwaysAllow.length > 0) {
        // Granted now, the call that replaces this one would run unseen. Its card offers it again.
        alwaysAllow = [];
        agent = await buildAgent();
      }
      if (actor) {
        const where = { runId: run.id, threadId };
        logDecisions = () => logApprovalDecisions(built.decided, where, actor, alwaysAllow);
      }
      if (alwaysAllow.length > 0) {
        const scope = { kind: "task" as const, id: run.taskName };
        const [grants, servers] = await Promise.all([
          grantRepo.listGrants(scope),
          listServerTools(),
        ]);
        const view = toGrantsView({ task: run.taskName, granted: [], suggested: [], servers });
        const refusal = alwaysAllowRefusal({
          tools: alwaysAllow,
          sourceKind: sourced.sourceKind,
          approved: built.approved,
          view,
          alreadyGranted: new Set(grants.map((g) => g.tool)),
        });
        if (refusal) return { ok: false, error: `${refusal} Nothing was resumed.` };
        // Written once the resume is claimed: the task's grants, and this run's.
        grantAlways = async () => {
          await grantRepo.addGrants(scope, withServers(alwaysAllow, servers, grants));
          await taskRepo.setRunGrants(run.id, [...new Set([...runGrants, ...alwaysAllow])]);
        };
      }
    } else {
      await releaseChangeOnResume(threadId, getCheckpointRelease);
      const built = await buildAnswersResume(agent, threadId, input);
      if (!built.ok) return built;
      command = built.command;
      outcomes = built.outcomes;
    }

    const { timeoutMs } = await policyForRun(sourced);
    return {
      ok: true,
      execute: async () => {
        // After the claim: a second click on the same pause records nothing.
        await logDecisions();
        await grantAlways();
        await recordRunModel(run.id);
        await threadRepo.clearRunError(threadId);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await agent.invoke(command as any, {
          configurable: {
            thread_id: threadId,
            [ELICITATION_OUTCOMES_KEY]: outcomes,
            ...(alwaysAllow.length > 0 && {
              [ALWAYS_ALLOW_KEY]: {
                tools: alwaysAllow,
                callIds: decidedIds,
              } satisfies AlwaysAllowed,
            }),
          },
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
