import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, lt, lte, or, sql, type SQL } from "drizzle-orm";
import type {
  NewRun,
  RunStatus,
  RunTrigger,
  StatusWrite,
  TaskEnablement,
  TaskRun,
  TaskStore,
} from "@agentailor/agent-tasks";
import db from "@/lib/database/db";
import { taskRuns, taskSettings } from "@/lib/database/schema";
import type { Bound } from "@/lib/activity/cursor";
import type { ModelRef } from "@/types/model";
import { columnToDate, toColumnTimestamp } from "@/lib/database/timestamps";

/**
 * Persistence for scheduled tasks: the owner's on/off choice per task, and every run. The ONLY ORM
 * seam for `task_setting` and `task_run`; it is also the `TaskStore` the scheduler runs on.
 * A run's `ref` is the thread it wrote to (`thread_id`).
 */

type RunRow = typeof taskRuns.$inferSelect;

/** What started a run: a task's schedule (or Run now), or a message on a channel. */
export type RunSourceKind = "task" | "channel";

/** A run as the app sees it: the package's `TaskRun`, plus what started it. */
export type AppRun = TaskRun & {
  sourceKind: RunSourceKind;
  sourceRef: string | null;
  /** When the owner last acted on it in the app (Run now, a resume). */
  ownerActedAt?: Date;
  /** The models it ran on, in order; absent when none was recorded. */
  models?: ModelRef[];
};

const isTask = eq(taskRuns.sourceKind, "task");

function toDomain(row: RunRow): AppRun {
  return {
    sourceKind: row.sourceKind as RunSourceKind,
    sourceRef: row.sourceRef,
    id: row.id,
    taskName: row.taskName,
    slot: columnToDate(row.slot),
    trigger: row.trigger as RunTrigger,
    status: row.status as RunStatus,
    ...(row.pauseReason ? { pauseReason: row.pauseReason } : {}),
    ...(row.error ? { error: row.error } : {}),
    ...(row.threadId ? { ref: row.threadId } : {}),
    startedAt: columnToDate(row.startedAt),
    ...(row.finishedAt ? { finishedAt: columnToDate(row.finishedAt) } : {}),
    attempts: row.attempts,
    ...(row.ownerActedAt ? { ownerActedAt: columnToDate(row.ownerActedAt) } : {}),
    ...(row.models ? { models: row.models as ModelRef[] } : {}),
  };
}

function column(date: Date): string {
  return toColumnTimestamp(date.toISOString())!;
}

/** A task's own overrides; absent uses the value for all tasks. */
export interface TaskLimits {
  timeoutMinutes?: number;
  maxRetries?: number;
}

export interface TaskSetting {
  taskName: string;
  enabled: boolean;
  enabledAt: Date | null;
  /** The owner's overrides; absent uses the global value, then the default. */
  limits: TaskLimits;
  /** Email the run's summary when it finishes. */
  emailSummary: boolean;
}

type SettingRow = typeof taskSettings.$inferSelect;

function toSetting(row: SettingRow): TaskSetting {
  return {
    taskName: row.taskName,
    enabled: row.enabled,
    enabledAt: row.enabledAt ? columnToDate(row.enabledAt) : null,
    limits: {
      ...(row.timeoutMinutes !== null ? { timeoutMinutes: row.timeoutMinutes } : {}),
      ...(row.maxRetries !== null ? { maxRetries: row.maxRetries } : {}),
    },
    emailSummary: row.emailSummary,
  };
}

export async function listSettings(): Promise<TaskSetting[]> {
  return (await db.select().from(taskSettings)).map(toSetting);
}

export async function getSetting(taskName: string): Promise<TaskSetting | null> {
  const [row] = await db.select().from(taskSettings).where(eq(taskSettings.taskName, taskName));
  return row ? toSetting(row) : null;
}

/** Turning a task on starts its clock now, so slots missed while it was off never run. */
export async function setEnabled(taskName: string, enabled: boolean): Promise<TaskSetting> {
  const now = column(new Date());
  const values = { taskName, enabled, enabledAt: enabled ? now : null, updatedAt: now };
  const [row] = await db
    .insert(taskSettings)
    .values(values)
    .onConflictDoUpdate({ target: taskSettings.taskName, set: values })
    .returning();
  return toSetting(row);
}

/** Set or clear (null) a task's overrides. A task never toggled is created off. */
export async function setLimits(
  taskName: string,
  limits: { timeoutMinutes?: number | null; maxRetries?: number | null },
): Promise<TaskSetting> {
  const now = column(new Date());
  const set = {
    ...(limits.timeoutMinutes !== undefined ? { timeoutMinutes: limits.timeoutMinutes } : {}),
    ...(limits.maxRetries !== undefined ? { maxRetries: limits.maxRetries } : {}),
    updatedAt: now,
  };
  const [row] = await db
    .insert(taskSettings)
    .values({ taskName, enabled: false, enabledAt: null, ...set })
    .onConflictDoUpdate({ target: taskSettings.taskName, set })
    .returning();
  return toSetting(row);
}

/** Whether a finished run's summary is emailed. A task never toggled is created off. */
export async function setEmailSummary(
  taskName: string,
  emailSummary: boolean,
): Promise<TaskSetting> {
  const set = { emailSummary, updatedAt: column(new Date()) };
  const [row] = await db
    .insert(taskSettings)
    .values({ taskName, enabled: false, enabledAt: null, ...set })
    .onConflictDoUpdate({ target: taskSettings.taskName, set })
    .returning();
  return toSetting(row);
}

/** The grants a run started with, or null if none were fixed yet. */
export async function getRunGrants(runId: string): Promise<string[] | null> {
  const [row] = await db
    .select({ grantedTools: taskRuns.grantedTools })
    .from(taskRuns)
    .where(eq(taskRuns.id, runId));
  return row?.grantedTools ?? null;
}

export async function setRunGrants(runId: string, tools: string[]): Promise<void> {
  await db.update(taskRuns).set({ grantedTools: tools }).where(eq(taskRuns.id, runId));
}

/** When the owner deleted this run's thread, or null. */
export async function getThreadDeletedAt(runId: string): Promise<Date | null> {
  const [row] = await db
    .select({ at: taskRuns.threadDeletedAt })
    .from(taskRuns)
    .where(eq(taskRuns.id, runId));
  return row?.at ? columnToDate(row.at) : null;
}

/**
 * The run keeps its record without its thread: `thread_id` cleared, `thread_deleted_at` set.
 * Only a finished run: a paused or running one still needs its thread. False otherwise.
 */
export async function detachThread(runId: string, threadId: string, at: Date): Promise<boolean> {
  const rows = await db
    .update(taskRuns)
    // The summary is read from the thread, so it goes with it.
    .set({ threadId: null, threadDeletedAt: column(at), summary: null })
    .where(
      and(
        eq(taskRuns.id, runId),
        eq(taskRuns.threadId, threadId),
        inArray(taskRuns.status, ["done", "failed"]),
      ),
    )
    .returning({ id: taskRuns.id });
  return rows.length > 0;
}

/** Every run, task or channel, most recent first. */
export async function listRuns(options: { limit?: number } = {}): Promise<AppRun[]> {
  const rows = await db
    .select()
    .from(taskRuns)
    .orderBy(desc(taskRuns.startedAt), desc(taskRuns.id))
    .limit(options.limit ?? 50);
  return rows.map(toDomain);
}

/** A run and the summary saved when it last settled. */
export interface RunWithSummary {
  run: AppRun;
  summary: string | null;
}

/** Most recent first, in these statuses; every one unless `limit` is given. */
export async function listRunsWithSummary(options: {
  status: readonly RunStatus[];
  limit?: number;
}): Promise<RunWithSummary[]> {
  if (options.status.length === 0) return [];
  const query = db
    .select()
    .from(taskRuns)
    .where(inArray(taskRuns.status, [...options.status]))
    .orderBy(desc(taskRuns.startedAt), desc(taskRuns.id));
  const rows = options.limit === undefined ? await query : await query.limit(options.limit);
  return rows.map((row) => ({ run: toDomain(row), summary: row.summary ?? null }));
}

/**
 * The Activity page's runs, any status, newest first by (started_at, id), after the bound, of
 * these source kinds. Uses the (started_at, id) index.
 */
export async function listActivity(options: {
  sourceKinds: RunSourceKind[];
  bound: Bound | null;
  limit: number;
}): Promise<RunWithSummary[]> {
  if (options.sourceKinds.length === 0) return [];
  let bound: SQL | undefined;
  if (options.bound) {
    const at = toColumnTimestamp(options.bound.at)!;
    bound =
      options.bound.mode === "lt"
        ? lt(taskRuns.startedAt, at)
        : options.bound.mode === "lte"
          ? lte(taskRuns.startedAt, at)
          : or(
              lt(taskRuns.startedAt, at),
              and(eq(taskRuns.startedAt, at), lt(taskRuns.id, options.bound.id)),
            );
  }
  const rows = await db
    .select()
    .from(taskRuns)
    .where(and(inArray(taskRuns.sourceKind, options.sourceKinds), bound))
    .orderBy(desc(taskRuns.startedAt), desc(taskRuns.id))
    .limit(options.limit);
  return rows.map((row) => ({ run: toDomain(row), summary: row.summary ?? null }));
}

/** A settled run, for the email notifier: its summary and whether its task emails it. */
export interface NotifiableRun extends RunWithSummary {
  emailSummary: boolean;
  /** When its status last changed: when it paused, failed or finished. */
  settledAt: Date;
}

/**
 * Runs paused, failed or done whose status changed after `after`, oldest change first. Task runs
 * get alerts; channel runs get a reply in their own thread.
 */
export async function listNotifiable(options: {
  after: Date;
  limit: number;
}): Promise<NotifiableRun[]> {
  const rows = await db
    .select({ run: taskRuns, emailSummary: taskSettings.emailSummary })
    .from(taskRuns)
    // A channel run is named after its channel: never join a task's settings to it.
    .leftJoin(taskSettings, and(isTask, eq(taskSettings.taskName, taskRuns.taskName)))
    .where(
      and(
        inArray(taskRuns.status, ["paused", "failed", "done"]),
        gt(taskRuns.statusChangedAt, column(options.after)),
      ),
    )
    .orderBy(asc(taskRuns.statusChangedAt), asc(taskRuns.id))
    .limit(options.limit);
  return rows.map((r) => ({
    run: toDomain(r.run),
    summary: r.run.summary ?? null,
    emailSummary: r.emailSummary ?? false,
    settledAt: columnToDate(r.run.statusChangedAt ?? r.run.startedAt),
  }));
}

/** Saved where a run settles (paused or done). */
export async function setRunSummary(runId: string, summary: string | null): Promise<void> {
  await db.update(taskRuns).set({ summary }).where(eq(taskRuns.id, runId));
}

/**
 * Adds the model an attempt or a resume runs on, unless it is already the last one. Written before
 * the model is called, so a run that fails has it too.
 */
export async function addRunModel(runId: string, { provider, model }: ModelRef): Promise<void> {
  const ref = sql`${JSON.stringify({ provider, model })}::jsonb`;
  await db
    .update(taskRuns)
    .set({
      models: sql`CASE WHEN ${taskRuns.models} -> -1 = ${ref} THEN ${taskRuns.models}
        ELSE coalesce(${taskRuns.models}, '[]'::jsonb) || ${ref} END`,
    })
    .where(eq(taskRuns.id, runId));
}

/** The summary saved when the run last settled, if it had one. */
export async function getRunSummary(runId: string): Promise<string | null> {
  const [row] = await db
    .select({ summary: taskRuns.summary })
    .from(taskRuns)
    .where(eq(taskRuns.id, runId))
    .limit(1);
  return row?.summary ?? null;
}

/** The paused or running run that wrote to this thread, if any. */
export async function findOpenRunByThread(threadId: string): Promise<AppRun | null> {
  const rows = await db
    .select()
    .from(taskRuns)
    .where(and(eq(taskRuns.threadId, threadId), inArray(taskRuns.status, ["paused", "running"])))
    .limit(1);
  return rows[0] ? toDomain(rows[0]) : null;
}

export async function getRun(runId: string): Promise<AppRun | null> {
  const [row] = await db.select().from(taskRuns).where(eq(taskRuns.id, runId)).limit(1);
  return row ? toDomain(row) : null;
}

/** The latest run that wrote to this thread, whatever its status. */
export async function findRunByThread(threadId: string): Promise<AppRun | null> {
  const [row] = await db
    .select()
    .from(taskRuns)
    .where(eq(taskRuns.threadId, threadId))
    .orderBy(desc(taskRuns.startedAt))
    .limit(1);
  return row ? toDomain(row) : null;
}

/**
 * Takes a paused run for a resume: `paused` -> `running`, compare-and-set, so of two resumes of
 * the same pause only one gets true. `startedAt` moves to now, so the scheduler doesn't take the
 * run for one a previous process left behind (docs/TASKS.md).
 */
export async function claimResume(runId: string, now: Date): Promise<boolean> {
  const rows = await db
    .update(taskRuns)
    .set({
      status: "running",
      pauseReason: null,
      error: null,
      startedAt: column(now),
      statusChangedAt: column(now),
      ownerActedAt: column(now),
    })
    .where(and(eq(taskRuns.id, runId), eq(taskRuns.status, "paused")))
    .returning({ id: taskRuns.id });
  return rows.length > 0;
}

// --- TaskStore ---

export async function listEnablements(): Promise<TaskEnablement[]> {
  const settings = await listSettings();
  return settings
    .filter((s) => s.enabled && s.enabledAt)
    .map((s) => ({ taskName: s.taskName, enabledAt: s.enabledAt! }));
}

export async function claimRun(input: NewRun): Promise<AppRun | null> {
  const [row] = await db
    .insert(taskRuns)
    .values({
      id: randomUUID(),
      taskName: input.taskName,
      slot: column(input.slot),
      trigger: input.trigger,
      status: "running",
      startedAt: column(input.startedAt),
      statusChangedAt: column(input.startedAt),
      // Run now is the owner in the app; a scheduled slot is not.
      ownerActedAt: input.trigger === "manual" ? column(input.startedAt) : null,
    })
    // The slot index is partial (task runs only); ON CONFLICT must name its predicate to use it.
    .onConflictDoNothing({ target: [taskRuns.taskName, taskRuns.slot], where: isTask })
    .returning();
  return row ? toDomain(row) : null;
}

/**
 * Start the run for one channel message, on the given thread. Null if that message already has a
 * run: `(source_kind, task_name, source_ref)` is unique.
 */
export async function claimChannelRun(input: {
  channel: string;
  messageId: string;
  threadId: string;
  startedAt: Date;
}): Promise<AppRun | null> {
  const [row] = await db
    .insert(taskRuns)
    .values({
      id: randomUUID(),
      taskName: input.channel,
      sourceKind: "channel",
      sourceRef: input.messageId,
      slot: column(input.startedAt),
      trigger: "message",
      status: "running",
      threadId: input.threadId,
      startedAt: column(input.startedAt),
      statusChangedAt: column(input.startedAt),
    })
    .onConflictDoNothing({
      target: [taskRuns.sourceKind, taskRuns.taskName, taskRuns.sourceRef],
      where: sql`${taskRuns.sourceRef} IS NOT NULL`,
    })
    .returning();
  return row ? toDomain(row) : null;
}

/** The run a channel message started, if any. */
export async function findChannelRun(channel: string, messageId: string): Promise<AppRun | null> {
  const [row] = await db
    .select()
    .from(taskRuns)
    .where(
      and(
        eq(taskRuns.sourceKind, "channel"),
        eq(taskRuns.taskName, channel),
        eq(taskRuns.sourceRef, messageId),
      ),
    )
    .limit(1);
  return row ? toDomain(row) : null;
}

export async function attachRef(runId: string, ref: string): Promise<void> {
  await db.update(taskRuns).set({ threadId: ref }).where(eq(taskRuns.id, runId));
}

export async function updateStatus(
  runId: string,
  from: readonly RunStatus[],
  write: StatusWrite,
): Promise<boolean> {
  if (from.length === 0) return false;
  // Every field is written, so an absent one clears the column (Drizzle skips `undefined`).
  const rows = await db
    .update(taskRuns)
    .set({
      status: write.status,
      pauseReason: write.pauseReason ?? null,
      error: write.error ?? null,
      finishedAt: write.finishedAt ? column(write.finishedAt) : null,
      statusChangedAt: column(write.finishedAt ?? new Date()),
    })
    .where(and(eq(taskRuns.id, runId), inArray(taskRuns.status, [...from])))
    .returning({ id: taskRuns.id });
  return rows.length > 0;
}

export async function hasOpenRun(taskName: string): Promise<boolean> {
  const rows = await db
    .select({ id: taskRuns.id })
    .from(taskRuns)
    .where(
      and(isTask, eq(taskRuns.taskName, taskName), inArray(taskRuns.status, ["running", "paused"])),
    )
    .limit(1);
  return rows.length > 0;
}

/** A task's run still running or paused, if any: what refuses deleting the task. */
export async function findOpenRun(taskName: string): Promise<AppRun | null> {
  const [row] = await db
    .select()
    .from(taskRuns)
    .where(
      and(isTask, eq(taskRuns.taskName, taskName), inArray(taskRuns.status, ["running", "paused"])),
    )
    .limit(1);
  return row ? toDomain(row) : null;
}

/** The threads a task's runs wrote to, for deleting the task. */
export async function listRunThreadIds(taskName: string): Promise<string[]> {
  const rows = await db
    .select({ threadId: taskRuns.threadId })
    .from(taskRuns)
    .where(and(isTask, eq(taskRuns.taskName, taskName)));
  return rows.flatMap((r) => (r.threadId ? [r.threadId] : []));
}

/** The ids of a task's runs. */
export async function listRunIds(taskName: string): Promise<string[]> {
  const rows = await db
    .select({ id: taskRuns.id })
    .from(taskRuns)
    .where(and(isTask, eq(taskRuns.taskName, taskName)));
  return rows.map((r) => r.id);
}

/** Every run's saved summary, emails' included, for the file reference check. */
export async function listRunSummaries(): Promise<string[]> {
  const rows = await db.select({ summary: taskRuns.summary }).from(taskRuns);
  return rows.flatMap((r) => (r.summary ? [r.summary] : []));
}

/** How many runs each task has, by name. */
export async function countRunsByTask(): Promise<Map<string, number>> {
  const rows = await db
    .select({ taskName: taskRuns.taskName, runs: sql<number>`count(*)::int` })
    .from(taskRuns)
    .where(isTask)
    .groupBy(taskRuns.taskName);
  return new Map(rows.map((r) => [r.taskName, r.runs]));
}

export async function listRunning(): Promise<AppRun[]> {
  const rows = await db
    .select()
    .from(taskRuns)
    // Task runs only: the scheduler would recover a channel run as a task that is gone.
    .where(and(isTask, eq(taskRuns.status, "running")))
    .orderBy(asc(taskRuns.startedAt), asc(taskRuns.id));
  return rows.map(toDomain);
}

/**
 * Fail every channel run still `running` that started before `before`. Channel runs run inside the
 * process and the scheduler recovers task runs only, so at startup these have nothing behind them.
 */
export async function failInterruptedChannelRuns(before: Date, error: string): Promise<number> {
  const now = column(new Date());
  const rows = await db
    .update(taskRuns)
    .set({ status: "failed", pauseReason: null, error, finishedAt: now, statusChangedAt: now })
    .where(
      and(
        eq(taskRuns.sourceKind, "channel"),
        eq(taskRuns.status, "running"),
        sql`${taskRuns.startedAt} < ${column(before)}`,
      ),
    )
    .returning({ id: taskRuns.id });
  return rows.length;
}

export async function restartRun(
  runId: string,
  expectedStartedAt: Date,
  write: { startedAt: Date; attempts: number },
): Promise<boolean> {
  const rows = await db
    .update(taskRuns)
    .set({ startedAt: column(write.startedAt), attempts: write.attempts })
    .where(
      and(
        eq(taskRuns.id, runId),
        eq(taskRuns.status, "running"),
        eq(taskRuns.startedAt, column(expectedStartedAt)),
      ),
    )
    .returning({ id: taskRuns.id });
  return rows.length > 0;
}

export const taskStore: TaskStore = {
  listEnablements,
  claimRun,
  attachRef,
  updateStatus,
  hasOpenRun,
  listRunning,
  restartRun,
};
