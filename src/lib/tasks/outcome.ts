import type { ExecutionOutcome, TaskDefinition, TaskRun } from "@agentailor/agent-tasks";
import { readPendingBatch, type GraphSnapshot } from "@/services/approvalDecisions";
import { AGENT_RECURSION_LIMIT } from "@/lib/agent/recursion";
import { isContextTooLong } from "@/lib/agent/runErrors";
import { isOwnerQuestion } from "@/lib/questions/ownerQuestion";
import { calendarDay, zoneLabel } from "@/lib/time/calendarDay";

/**
 * Pure helpers for running a task on the agent. Free of I/O so they test without a database.
 */

const asksForInput = (value: unknown) =>
  (value as { type?: unknown } | null)?.type === "mcp_elicitation";

/**
 * Where a run stands once the agent stops: waiting on the approval gate, on Cameron's own
 * question (`ask_owner`), on a connected server's question (a grant never answers one), or
 * finished.
 */
export function outcomeOf(snapshot: GraphSnapshot): ExecutionOutcome {
  if (readPendingBatch(snapshot).actionRequests.length > 0) {
    return { status: "paused", reason: "approval" };
  }
  const values = snapshot.tasks?.flatMap((t) => (t.interrupts ?? []).map((i) => i.value)) ?? [];
  if (values.some(isOwnerQuestion)) return { status: "paused", reason: "question" };
  if (values.some(asksForInput)) return { status: "paused", reason: "server_request" };
  const interrupted = snapshot.tasks?.some((t) => (t.interrupts ?? []).length > 0);
  return interrupted ? { status: "paused", reason: "interrupt" } : { status: "done" };
}

/** A checkpoint snapshot, with the nodes the graph would run next. */
export type RunSnapshot = GraphSnapshot & { next?: readonly string[] };

/**
 * What a retry or a recovered run does with the thread an earlier attempt left:
 * - `start`: nothing was saved (it failed before the first step), so send the brief;
 * - `resume`: the graph stopped between steps, so continue from the last checkpoint;
 * - `settled`: it already finished or paused; only the outcome is left to record.
 */
export function continuationOf(snapshot: RunSnapshot): "start" | "resume" | "settled" {
  if ((snapshot.values?.messages ?? []).length === 0) return "start";
  if (snapshot.tasks?.some((t) => (t.interrupts ?? []).length > 0)) return "settled";
  return (snapshot.next ?? []).length > 0 ? "resume" : "settled";
}

/**
 * How an unattended run's approvals look from the agent's side. The owner approves in the app and
 * the call just returns, so without this the agent reported an approved, finished write as still
 * waiting. Shared by task and email runs.
 */
export const APPROVAL_PAUSES =
  "pauses until they decide in the app. If its result comes back, they approved it and it ran: " +
  "report it as done.";

/**
 * The run's first message: who is (not) there, then the task's own brief. `granted` is the run's
 * grants, fixed when it started: without them the agent reports a granted write as "submitted for
 * approval" when it already ran. `day` is the run's slot in its zone: a run that pauses or is
 * recovered can continue days later, and "last month" must still mean the slot's.
 */
export function taskMessage(
  task: TaskDefinition,
  granted: readonly string[] = [],
  day?: { slot: Date; timezone: string; isSet: boolean },
): string {
  const approval =
    granted.length > 0
      ? [
          "These tools run without asking, because the owner granted them to this task: " +
            `${granted.map((t) => `\`${t}\``).join(", ")}. Anything else that needs their approval ${APPROVAL_PAUSES}`,
        ]
      : [`Anything that needs their approval ${APPROVAL_PAUSES}`];
  return [
    `Scheduled task: ${task.name}. The owner is not here; they will read this thread later.`,
    ...(day
      ? [
          `This run is for ${calendarDay(day.slot, day.timezone).long} (${zoneLabel(day)}). ` +
            "Treat that as today, even if it continues on a later day.",
        ]
      : []),
    ...approval,
    "If you need something only the owner can tell you, ask with `ask_owner`: the run waits " +
      "until they answer in the app, then continues. A question written in your reply is never " +
      "answered.",
    "If a connected server needs signing in, ask them with `ask_owner` to sign in on " +
      "Connections, then try again once they answer.",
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
  if (isContextTooLong(error)) {
    return {
      status: "failed",
      error:
        "The run grew too long for the selected model. Pick a model with a larger context in " +
        "Settings, or ask for less in the task's brief.",
    };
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

const messageType = (m: unknown) => {
  const msg = m as { type?: unknown; getType?: () => string } | null;
  return typeof msg?.getType === "function" ? msg.getType() : msg?.type;
};

/**
 * The run's last agent message with text, capped: what Home shows for it. Stops at the run's own
 * message, like `runSummaryOf`: a follow-up email's run never takes the previous one's answer.
 */
export function summaryOf(snapshot: GraphSnapshot): string | null {
  const messages = snapshot.values?.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const type = messageType(messages[i]);
    if (type === "human") return null;
    if (type !== "ai") continue;
    const text = textOfContent(messages[i].content).trim();
    if (!text) continue;
    return text.length > MAX_SUMMARY_CHARS ? `${text.slice(0, MAX_SUMMARY_CHARS - 1)}…` : text;
  }
  return null;
}
