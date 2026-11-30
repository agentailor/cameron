/** The `GET /api/home` wire shape. Type imports only, so client components can use them. */
import type { TaskRunStatus } from "./task";

/** What a run wrote, from its recorded writes. */
export interface WriteCounts {
  /** Writes that succeeded. */
  written: number;
  /** Of those, the ones that ran under a grant, without asking. */
  granted: number;
  /** Writes the tool reported as failed. */
  failed: number;
}

export interface HomeRun {
  id: string;
  taskName: string;
  status: TaskRunStatus;
  pauseReason: string | null;
  error: string | null;
  /** What started it: a task, or a message on a channel. */
  source: "task" | "channel";
  trigger: "schedule" | "manual" | "message";
  startedAt: string;
  finishedAt: string | null;
  /** The run's last agent message with text, saved when it settled; null before then. */
  summary: string | null;
  writes: WriteCounts;
}

export interface HomeTask {
  name: string;
  description: string;
  nextRunAt: string;
}

export interface HomeResponse {
  /** Every paused run, newest first: what waits on the owner. */
  needsYou: HomeRun[];
  /** The latest runs that aren't paused, newest first. */
  recent: HomeRun[];
  /** Enabled tasks, soonest first. */
  comingUp: HomeTask[];
  /** Tasks that are turned off. */
  tasksOff: number;
}
