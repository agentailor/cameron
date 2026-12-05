import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import db from "@/lib/database/db";
import { taskRunWrites } from "@/lib/database/schema";
import { columnToDate, toColumnTimestamp } from "@/lib/database/timestamps";
import type {
  NewRunWrite,
  RunWrite,
  RunWriteOutline,
  RunWriteSource,
  UndoTarget,
} from "@/types/runWrite";

/** The writes task runs made (`task_run_write`). The ONLY ORM seam for that table. */

type Row = typeof taskRunWrites.$inferSelect;

function toDomain(row: Row): RunWrite {
  return {
    id: row.id,
    runId: row.runId,
    toolCallId: row.toolCallId,
    tool: row.tool,
    source: row.source as RunWriteSource,
    args: row.args,
    result: row.result ?? null,
    targets: (row.targets as UndoTarget[] | null) ?? null,
    createdAt: columnToDate(row.createdAt),
    undoneAt: row.undoneAt ? columnToDate(row.undoneAt) : null,
  };
}

const column = (date: Date) => toColumnTimestamp(date.toISOString())!;

export async function record(input: NewRunWrite, at = new Date()): Promise<RunWrite> {
  const [row] = await db
    .insert(taskRunWrites)
    .values({
      id: randomUUID(),
      runId: input.runId,
      toolCallId: input.toolCallId,
      tool: input.tool,
      source: input.source,
      args: input.args ?? {},
      result: input.result ?? null,
      targets: input.targets,
      createdAt: column(at),
    })
    .returning();
  return toDomain(row);
}

/**
 * The arguments and results of recorded writes as JSON text, for the file reference check: a
 * run's page shows a write's file. Only `runId`'s when given.
 */
export async function listReferenceTexts(runIds?: string[]): Promise<string[]> {
  if (runIds && runIds.length === 0) return [];
  const rows = await db
    .select({ args: taskRunWrites.args, result: taskRunWrites.result })
    .from(taskRunWrites)
    .where(runIds ? inArray(taskRunWrites.runId, runIds) : undefined);
  return rows.map((r) => JSON.stringify([r.args, r.result]));
}

/** In the order they ran. */
export async function listForRun(runId: string): Promise<RunWrite[]> {
  const rows = await db
    .select()
    .from(taskRunWrites)
    .where(eq(taskRunWrites.runId, runId))
    .orderBy(asc(taskRunWrites.createdAt), asc(taskRunWrites.id));
  return rows.map(toDomain);
}

export async function get(id: string): Promise<RunWrite | null> {
  const [row] = await db.select().from(taskRunWrites).where(eq(taskRunWrites.id, id)).limit(1);
  return row ? toDomain(row) : null;
}

/** Compare-and-set: false when it was already marked undone. */
export async function markUndone(id: string, at = new Date()): Promise<boolean> {
  const rows = await db
    .update(taskRunWrites)
    .set({ undoneAt: column(at) })
    .where(and(eq(taskRunWrites.id, id), isNull(taskRunWrites.undoneAt)))
    .returning({ id: taskRunWrites.id });
  return rows.length > 0;
}

/** Enough of each write to count it: source, and the result's `ok` and `error` fields only. */
export async function outlinesForRuns(runIds: string[]): Promise<RunWriteOutline[]> {
  if (runIds.length === 0) return [];
  const rows = await db
    .select({
      runId: taskRunWrites.runId,
      source: taskRunWrites.source,
      ok: sql<unknown>`${taskRunWrites.result} -> 'ok'`,
      error: sql<unknown>`${taskRunWrites.result} -> 'error'`,
    })
    .from(taskRunWrites)
    .where(inArray(taskRunWrites.runId, runIds));
  return rows.map((r) => ({
    runId: r.runId,
    source: r.source as RunWriteSource,
    result: { ok: r.ok ?? undefined, error: r.error ?? undefined },
  }));
}
