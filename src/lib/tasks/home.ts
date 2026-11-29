import type { TaskRun } from "@agentailor/agent-tasks";
import type { RunWithSummary } from "@/lib/repositories/taskRepository";
import type { HomeRun, HomeTask, WriteCounts } from "@/types/home";
import type { RunWriteOutline } from "@/types/runWrite";
import type { TaskView } from "@/types/task";
import { failureOf } from "./writes";

/** Pure projections for `GET /api/home`. See docs/UI.md. */

/** How many runs "Recent runs" shows. */
export const RECENT_RUNS = 5;

const NONE: WriteCounts = { written: 0, granted: 0, failed: 0 };

/** Per run: succeeded, of those granted, and failed. A run with no writes is absent. */
export function countWrites(outlines: RunWriteOutline[]): Map<string, WriteCounts> {
  const counts = new Map<string, WriteCounts>();
  for (const w of outlines) {
    const c = { ...(counts.get(w.runId) ?? NONE) };
    if (failureOf(w.result) !== null) c.failed++;
    else {
      c.written++;
      if (w.source === "granted") c.granted++;
    }
    counts.set(w.runId, c);
  }
  return counts;
}

function runOf(run: TaskRun): Omit<HomeRun, "summary" | "writes" | "missingAccess"> {
  return {
    id: run.id,
    taskName: run.taskName,
    status: run.status,
    pauseReason: run.pauseReason ?? null,
    error: run.error ?? null,
    trigger: run.trigger,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
  };
}

export function toHomeRun(
  { run, summary, missingAccess }: RunWithSummary,
  counts: Map<string, WriteCounts>,
): HomeRun {
  return { ...runOf(run), summary, missingAccess, writes: counts.get(run.id) ?? NONE };
}

/** Enabled tasks soonest first, and how many are off. */
export function comingUpOf(tasks: TaskView[]): { comingUp: HomeTask[]; tasksOff: number } {
  const comingUp = tasks
    .filter((t): t is TaskView & { nextRunAt: string } => t.enabled && t.nextRunAt !== null)
    .map((t) => ({ name: t.name, description: t.description, nextRunAt: t.nextRunAt }))
    .sort((a, b) => a.nextRunAt.localeCompare(b.nextRunAt) || a.name.localeCompare(b.name));
  return { comingUp, tasksOff: tasks.filter((t) => !t.enabled).length };
}
