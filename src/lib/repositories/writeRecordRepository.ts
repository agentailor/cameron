import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import db from "@/lib/database/db";
import { writeRecords } from "@/lib/database/schema";
import { columnToDate, toColumnTimestamp } from "@/lib/database/timestamps";
import type {
  NewWriteRecord,
  UndoTarget,
  WriteAllowance,
  WriteBefore,
  WriteOrigin,
  WriteRecord,
  WriteRecordOutline,
} from "@/types/writeRecord";

/**
 * Every write Cameron made (`write_record`). The ONLY ORM seam for that table. Indexed by time
 * and by origin + time, so a page by day, filtered by source, is an index scan.
 */

type Row = typeof writeRecords.$inferSelect;

function toDomain(row: Row): WriteRecord {
  return {
    id: row.id,
    origin: row.origin as WriteOrigin,
    runId: row.runId,
    threadId: row.threadId,
    toolCallId: row.toolCallId,
    tool: row.tool,
    allowance: row.allowance as WriteAllowance,
    args: row.args,
    result: row.result ?? null,
    targets: (row.targets as UndoTarget[] | null) ?? null,
    before: (row.before as WriteBefore | null) ?? null,
    createdAt: columnToDate(row.createdAt),
    undoneAt: row.undoneAt ? columnToDate(row.undoneAt) : null,
  };
}

const column = (date: Date) => toColumnTimestamp(date.toISOString())!;

export async function record(input: NewWriteRecord, at = new Date()): Promise<WriteRecord> {
  const [row] = await db
    .insert(writeRecords)
    .values({
      id: randomUUID(),
      origin: input.origin,
      runId: input.runId,
      threadId: input.threadId,
      toolCallId: input.toolCallId,
      tool: input.tool,
      allowance: input.allowance,
      args: input.args ?? {},
      result: input.result ?? null,
      targets: input.targets,
      before: input.before,
      createdAt: column(at),
    })
    .returning();
  return toDomain(row);
}

/**
 * The arguments, results and snapshots of recorded writes as JSON text, for the file reference
 * check: a record can point at an upload. Only `runIds`' when given.
 */
export async function listReferenceTexts(runIds?: string[]): Promise<string[]> {
  if (runIds && runIds.length === 0) return [];
  const rows = await db
    .select({ args: writeRecords.args, result: writeRecords.result, before: writeRecords.before })
    .from(writeRecords)
    .where(runIds ? inArray(writeRecords.runId, runIds) : undefined);
  return rows.map((r) => JSON.stringify([r.args, r.result, r.before]));
}

/** In the order they ran. */
export async function listForRun(runId: string): Promise<WriteRecord[]> {
  const rows = await db
    .select()
    .from(writeRecords)
    .where(eq(writeRecords.runId, runId))
    .orderBy(asc(writeRecords.createdAt), asc(writeRecords.id));
  return rows.map(toDomain);
}

export async function get(id: string): Promise<WriteRecord | null> {
  const [row] = await db.select().from(writeRecords).where(eq(writeRecords.id, id)).limit(1);
  return row ? toDomain(row) : null;
}

/** Compare-and-set: false when it was already marked undone. */
export async function markUndone(id: string, at = new Date()): Promise<boolean> {
  const rows = await db
    .update(writeRecords)
    .set({ undoneAt: column(at) })
    .where(and(eq(writeRecords.id, id), isNull(writeRecords.undoneAt)))
    .returning({ id: writeRecords.id });
  return rows.length > 0;
}

/**
 * Enough of each gated write to count it: allowance, and the result's `ok` and `error` fields
 * only. Memory writes (`ungated`) are left out: Home and the emails count what the gate covers.
 */
export async function outlinesForRuns(runIds: string[]): Promise<WriteRecordOutline[]> {
  if (runIds.length === 0) return [];
  const rows = await db
    .select({
      runId: writeRecords.runId,
      allowance: writeRecords.allowance,
      ok: sql<unknown>`${writeRecords.result} -> 'ok'`,
      error: sql<unknown>`${writeRecords.result} -> 'error'`,
    })
    .from(writeRecords)
    .where(and(inArray(writeRecords.runId, runIds), ne(writeRecords.allowance, "ungated")));
  return rows.map((r) => ({
    runId: r.runId ?? "",
    allowance: r.allowance as WriteAllowance,
    result: { ok: r.ok ?? undefined, error: r.error ?? undefined },
  }));
}
