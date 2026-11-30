import {
  DEFAULT_MAX_CONCURRENT_RUNS,
  DEFAULT_TASK_POLICY,
  nextSlot,
  type TaskDefinition,
  type TaskRun,
} from "@agentailor/agent-tasks";
import type { TaskSetting } from "@/lib/repositories/taskRepository";
import type { TaskLimitsView, TaskRunView, TaskView } from "@/types/task";
import type { MessageResponse } from "@/types/message";
import type { GlobalLimits } from "./settings";

/** Pure projections from the package's types to the `/api/tasks` payload. */

export function toTaskView(
  task: TaskDefinition,
  setting: TaskSetting | undefined,
  timezone: string,
  now: Date,
  grantedTools: string[] = [],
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

export function toRunView(run: TaskRun): TaskRunView {
  return {
    id: run.id,
    taskName: run.taskName,
    slot: run.slot.toISOString(),
    trigger: run.trigger,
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

/** A run's summary: its last agent message with text (its report, or what it stopped on). */
export function runSummaryOf(messages: MessageResponse[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.type !== "ai") continue;
    const text = textOf(m.data.content).trim();
    if (text) return text;
  }
  return null;
}
