import {
  DEFAULT_MAX_CONCURRENT_RUNS,
  DEFAULT_TASK_POLICY,
  nextSlot,
  type TaskDefinition,
  type TaskRun,
} from "@agentailor/agent-tasks";
import type { AppRun, TaskSetting } from "@/lib/repositories/taskRepository";
import type { TaskLimitsView, TaskRunView, TaskView } from "@/types/task";
import type { MessageResponse } from "@/types/message";
import type { GlobalLimits } from "./settings";
import type { TaskOrigin } from "./mergeTasks";

/** Pure projections from the package's types to the `/api/tasks` payload. */

export function toTaskView(
  task: TaskDefinition & { origin?: TaskOrigin },
  setting: TaskSetting | undefined,
  timezone: string,
  now: Date,
  grantedTools: string[] = [],
  runCount = 0,
  needs: string[] = [],
): TaskView {
  const enabled = setting?.enabled ?? false;
  const zone = task.timezone ?? timezone;
  return {
    name: task.name,
    description: task.description,
    schedule: task.schedule,
    timezone: zone,
    enabled,
    nextRunAt: enabled ? nextSlot(task.schedule, { now, timezone: zone }).toISOString() : null,
    limits: {
      timeoutMinutes: setting?.limits.timeoutMinutes ?? null,
      maxRetries: setting?.limits.maxRetries ?? null,
    },
    grantedTools,
    // Cameron reads a task's declared tools as the ones to suggest granting.
    suggestedGrants: task.tools ?? [],
    emailSummary: setting?.emailSummary ?? false,
    origin: task.origin ?? "built-in",
    runCount,
    // A recommended task joins the owner's once a setting exists: only turning it on creates one.
    joined: setting !== undefined,
    needs,
  };
}

export function toLimitsView(global: GlobalLimits): TaskLimitsView {
  return {
    set: {
      maxConcurrentRuns: global.maxConcurrentRuns ?? null,
      timeoutMinutes: global.timeoutMinutes ?? null,
      maxRetries: global.maxRetries ?? null,
    },
    defaults: {
      maxConcurrentRuns: DEFAULT_MAX_CONCURRENT_RUNS,
      timeoutMinutes: DEFAULT_TASK_POLICY.timeoutMs / 60_000,
      maxRetries: DEFAULT_TASK_POLICY.maxRetries,
    },
  };
}

/** A run's wire view. A run straight from the scheduler (Run now) is a task run. */
export function toRunView(run: TaskRun & Partial<Pick<AppRun, "sourceKind">>): TaskRunView {
  return {
    id: run.id,
    taskName: run.taskName,
    source: run.sourceKind ?? "task",
    slot: run.slot.toISOString(),
    trigger: run.trigger as TaskRunView["trigger"],
    status: run.status,
    attempts: run.attempts,
    pauseReason: run.pauseReason ?? null,
    error: run.error ?? null,
    threadId: run.ref ?? null,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
  };
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((b) =>
      (b as { type?: string }).type === "text" ? ((b as { text?: string }).text ?? "") : "",
    )
    .join("");
}

/**
 * What the thread's latest run says: its last agent message with text (its report, or what it
 * stopped on). Stops at the run's own message: an email conversation holds several runs, and an
 * earlier one's answer is not this one's.
 */
export function runSummaryOf(messages: MessageResponse[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.type === "human") return null;
    if (m.type !== "ai") continue;
    const text = textOf(m.data.content).trim();
    if (text) return text;
  }
  return null;
}

/**
 * A run's answer, for its page and its email reply. Only the thread's latest run is read from the
 * thread; an earlier one has the summary saved when it settled. The latest uses its own saved
 * summary only when the thread can't be read: a turn with no text has no answer.
 */
export function runAnswerOf(run: {
  isLatest: boolean;
  messages: MessageResponse[];
  saved: string | null;
}): string | null {
  return run.isLatest && run.messages.length > 0 ? runSummaryOf(run.messages) : run.saved;
}
