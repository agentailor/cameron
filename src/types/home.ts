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

/** A sum read from a paused run's pending calls' own arguments. */
export interface HomeAmount {
  value: number;
  /** Upper-case ISO code. */
  currency: string;
}

/** What the page says about now, read in the owner's time zone. */
export interface HomeHeader {
  /** "Good morning" */
  greeting: string;
  /** "Friday 4 December" */
  date: string;
  /** "Sat 09:00", or null with no task on */
  nextRun: string | null;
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
  /** What a paused run's pending calls would log; null when not honestly derivable. */
  amount: HomeAmount | null;
}

export interface HomeTask {
  name: string;
  description: string;
  nextRunAt: string;
}

export interface HomeResponse {
  header: HomeHeader;
  /** The owner's IANA zone: every time on the page is shown in it. */
  timezone: string;
  /** Every paused run, newest first: what waits on the owner. */
  needsYou: HomeRun[];
  /** The latest runs that aren't paused, newest first. */
  recent: HomeRun[];
  /** Enabled tasks, soonest first. */
  comingUp: HomeTask[];
  /** Tasks that are turned off. */
  tasksOff: number;
}
