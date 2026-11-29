import type { ExecutionOutcome, TaskDefinition, TaskRun } from "@agentailor/agent-tasks";
import { readPendingBatch, type GraphSnapshot } from "@/services/approvalDecisions";
import { AGENT_RECURSION_LIMIT } from "@/lib/agent/recursion";
import { isMissingAccessInterrupt } from "@/lib/agent/missingAccessPause";
import { MISSING_ACCESS, type MissingAccess } from "./missingAccess";

/**
 * Pure helpers for running a task on the agent. Free of I/O so they test without a database.
 */

const asksForInput = (value: unknown) =>
  (value as { type?: unknown } | null)?.type === "mcp_elicitation";

const interruptValues = (snapshot: GraphSnapshot): unknown[] =>
  snapshot.tasks?.flatMap((t) => (t.interrupts ?? []).map((i) => i.value)) ?? [];

/**
 * Where a run stands once the agent stops: waiting on the approval gate, on a connected server's
 * question (a grant never answers one), on access to a server, or finished. A question comes
 * before missing access: it is answered first, and the call missing access re-pauses after.
 */
export function outcomeOf(snapshot: GraphSnapshot): ExecutionOutcome {
  if (readPendingBatch(snapshot).actionRequests.length > 0) {
    return { status: "paused", reason: "approval" };
  }
  const values = interruptValues(snapshot);
  if (values.some(asksForInput)) return { status: "paused", reason: "server_request" };
  if (values.some(isMissingAccessInterrupt)) return { status: "paused", reason: MISSING_ACCESS };
  const interrupted = snapshot.tasks?.some((t) => (t.interrupts ?? []).length > 0);
  return interrupted ? { status: "paused", reason: "interrupt" } : { status: "done" };
}

/** The servers the run's calls paused on, one entry per server, as the interrupts name them. */
export function missingAccessOf(snapshot: GraphSnapshot): MissingAccess[] {
  const seen = new Map<string, MissingAccess>();
  for (const v of interruptValues(snapshot)) {
    if (!isMissingAccessInterrupt(v) || seen.has(v.server)) continue;
    seen.set(v.server, {
      server: v.server,
      serverId: v.serverId ?? null,
      problem: v.error === "auth_required" ? "sign_in" : "missing",
    });
  }
  return [...seen.values()];
}

/** A checkpoint snapshot, with the nodes the graph would run next. */
export type RunSnapshot = GraphSnapshot & { next?: readonly string[] };

/**
 * What a retry or a recovered run does with the thread an earlier attempt left:
 * - `start`: nothing was saved (it failed before the first step), so send the brief;
 * - `resume`: the graph stopped between steps, or on missing access, so continue from the last
 *   checkpoint;
 * - `settled`: it already finished or paused; only the outcome is left to record.
 */
export function continuationOf(snapshot: RunSnapshot): "start" | "resume" | "settled" {
  if ((snapshot.values?.messages ?? []).length === 0) return "start";
  const values = interruptValues(snapshot);
  // Paused on access only: continuing re-runs those calls, which try the server again.
  if (values.length > 0 && values.every(isMissingAccessInterrupt)) return "resume";
  if (values.length > 0) return "settled";
  return (snapshot.next ?? []).length > 0 ? "resume" : "settled";
}

/** The first message of a task's thread: who is (not) there, then the task's own brief. */
/**
 * The run's first message. `granted` is the run's grants, fixed when it started: without them the
 * agent reports a granted write as "submitted for approval" when it already ran.
 */
export function taskMessage(task: TaskDefinition, granted: readonly string[] = []): string {
  const approval =
    granted.length > 0
      ? [
          "These tools run without asking, because the owner granted them to this task: " +
            `${granted.map((t) => `\`${t}\``).join(", ")}. Anything else that needs their approval waits for them.`,
        ]
      : ["Anything that needs their approval waits for them."];
  return [
    `Scheduled task: ${task.name}. The owner is not here; they will read this thread later.`,
    ...approval,
    "Don't ask questions they can't answer now: if something you need is missing, say what it is" +
      " and stop.",
    ...(granted.length > 0 ? ["In your report, say which changes you made without asking."] : []),
    "",
    task.brief,
  ].join("\n");
}

export function taskThreadTitle(task: TaskDefinition, run: TaskRun): string {
  return `${task.name} · ${run.slot.toISOString().slice(0, 10)}`;
}

/**
 * A failure another attempt would repeat, returned instead of thrown: the package retries thrown
 * errors only. Matched by name, not `instanceof`, because LangGraph can load twice.
 */
export function permanentFailureOf(error: unknown): ExecutionOutcome | null {
  if (!(error instanceof Error)) return null;
  if (error.name === "GraphRecursionError") {
    return { status: "failed", error: `Ran out of steps (limit ${AGENT_RECURSION_LIMIT}).` };
  }
  if (error.name === "ModelNotConfiguredError") return { status: "failed", error: error.message };
  return null;
}

/** Longest summary kept on the run; the run page reads the full report from the thread. */
export const MAX_SUMMARY_CHARS = 1_000;

function textOfContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((b) =>
      (b as { type?: string }).type === "text" ? ((b as { text?: string }).text ?? "") : "",
    )
    .join("");
}

const isAgentMessage = (m: unknown) => {
  const msg = m as { type?: unknown; getType?: () => string } | null;
  return (typeof msg?.getType === "function" ? msg.getType() : msg?.type) === "ai";
};

/** The run's last agent message with text, capped: what Home shows for it. */
export function summaryOf(snapshot: GraphSnapshot): string | null {
  const messages = snapshot.values?.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    if (!isAgentMessage(messages[i])) continue;
    const text = textOfContent(messages[i].content).trim();
    if (!text) continue;
    return text.length > MAX_SUMMARY_CHARS ? `${text.slice(0, MAX_SUMMARY_CHARS - 1)}…` : text;
  }
  return null;
}
