import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import db from "@/lib/database/db";
import { taskRuns, threads, writeRecords } from "@/lib/database/schema";
import { OWN_WRITE_TOOL_NAMES } from "@/lib/agent/gatedTools";
import { columnToDate, toColumnTimestamp } from "@/lib/database/timestamps";
import type { ActivityWriteRow } from "@/types/activity";
import type { Bound } from "@/lib/activity/cursor";
import type { ModelMark } from "@/types/model";
import type {
  NewWriteRecord,
  RecordedCall,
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
    model: (row.model as ModelMark | null) ?? null,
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
      model: input.model,
      createdAt: column(at),
    })
    .returning();
  return toDomain(row);
}

/** What was recorded for a call of this thread (`writeKeyOf`), or null when it never ran. */
export async function findCall(threadId: string, toolCallId: string): Promise<RecordedCall | null> {
  const [row] = await db
    .select({
      id: writeRecords.id,
      result: writeRecords.result,
      undoneAt: writeRecords.undoneAt,
    })
    .from(writeRecords)
    .where(and(eq(writeRecords.threadId, threadId), eq(writeRecords.toolCallId, toolCallId)))
    .limit(1);
  return row ? { id: row.id, result: row.result ?? null, undone: row.undoneAt !== null } : null;
}

/** Frees an undone write's call to be recorded again; its record stays, without the call id. */
export async function releaseCall(id: string): Promise<void> {
  await db
    .update(writeRecords)
    .set({ toolCallId: "" })
    .where(and(eq(writeRecords.id, id), isNotNull(writeRecords.undoneAt)));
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
 * Enough of each gated call to count it: tool, allowance, and the result's `ok` and `error` fields
 * only. Memory writes (`ungated`) are left out: Home and the emails count what the gate covers.
 */
export async function outlinesForRuns(runIds: string[]): Promise<WriteRecordOutline[]> {
  if (runIds.length === 0) return [];
  const rows = await db
    .select({
      runId: writeRecords.runId,
      tool: writeRecords.tool,
      allowance: writeRecords.allowance,
      ok: sql<unknown>`${writeRecords.result} -> 'ok'`,
      error: sql<unknown>`${writeRecords.result} -> 'error'`,
    })
    .from(writeRecords)
    .where(and(inArray(writeRecords.runId, runIds), ne(writeRecords.allowance, "ungated")));
  return rows.map((r) => ({
    runId: r.runId ?? "",
    tool: r.tool,
    allowance: r.allowance as WriteAllowance,
    result: { ok: r.ok ?? undefined, error: r.error ?? undefined },
  }));
}

/** Deletes one record (not what it wrote). False when there is none. */
export async function remove(id: string): Promise<boolean> {
  const rows = await db
    .delete(writeRecords)
    .where(eq(writeRecords.id, id))
    .returning({ id: writeRecords.id });
  return rows.length > 0;
}

/**
 * A write that changed something: the tool didn't report `ok: false` or an `error` code. The same
 * rule as `succeeded()` in `lib/activity/view.ts`; a record with no result counts as succeeded.
 */
const succeededSql = sql`NOT (
  coalesce(${writeRecords.result} -> 'ok' = 'false'::jsonb, false)
  OR coalesce(jsonb_typeof(${writeRecords.result} -> 'error') = 'string', false)
)`;

function boundSql(bound: Bound | null): SQL | undefined {
  if (!bound) return undefined;
  const at = toColumnTimestamp(bound.at)!;
  if (bound.mode === "lt") return lt(writeRecords.createdAt, at);
  if (bound.mode === "lte") return lte(writeRecords.createdAt, at);
  return or(
    lt(writeRecords.createdAt, at),
    and(eq(writeRecords.createdAt, at), lt(writeRecords.id, bound.id)),
  );
}

/**
 * The Activity page's writes: only those that succeeded, newest first by (time, id), after the
 * bound, with the chat and run each names when they still exist. Uses the (created_at, id) and
 * (origin, created_at, id) indexes.
 */
export async function listActivity(options: {
  origins: WriteOrigin[];
  /** Leaves out connected servers' tools (`isConnectedTool`), in SQL so a page stays full. */
  ownOnly: boolean;
  bound: Bound | null;
  limit: number;
}): Promise<ActivityWriteRow[]> {
  if (options.origins.length === 0) return [];
  const rows = await db
    .select({
      write: writeRecords,
      threadTitle: threads.title,
      taskName: taskRuns.taskName,
      sourceKind: taskRuns.sourceKind,
    })
    .from(writeRecords)
    .leftJoin(threads, eq(threads.id, writeRecords.threadId))
    .leftJoin(taskRuns, eq(taskRuns.id, writeRecords.runId))
    .where(
      and(
        succeededSql,
        options.origins.length < 3 ? inArray(writeRecords.origin, options.origins) : undefined,
        options.ownOnly ? inArray(writeRecords.tool, [...OWN_WRITE_TOOL_NAMES]) : undefined,
        boundSql(options.bound),
      ),
    )
    .orderBy(desc(writeRecords.createdAt), desc(writeRecords.id))
    .limit(options.limit);
  return rows.map((r) => ({
    record: toDomain(r.write),
    thread: r.threadTitle === null ? null : { title: r.threadTitle },
    run:
      r.taskName === null
        ? null
        : { taskName: r.taskName, sourceKind: r.sourceKind as "task" | "channel" },
  }));
}
