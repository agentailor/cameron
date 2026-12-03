import { and, asc, count as countRows, eq } from "drizzle-orm";
import type { TaskDefinition } from "@agentailor/agent-tasks";
import db from "@/lib/database/db";
import { ownTasks, toolGrants } from "@/lib/database/schema";
import { columnToDate } from "@/lib/database/timestamps";
import { ConflictError, isUniqueViolation } from "@/lib/database/errors";

/**
 * Persistence for tasks of the owner's own (v10). The ONLY ORM seam for the `task` table: callers
 * get plain definitions. Validation (`validateTask`, the name across built-ins, the cap) belongs
 * to the caller; this layer stores what it is given. See docs/TASKS.md.
 */

/** A stored task: its definition, and `version` (the raw `updated_at`) for a guarded edit. */
export interface OwnTask extends TaskDefinition {
  version: string;
  createdAt: Date;
  updatedAt: Date;
}

type Row = typeof ownTasks.$inferSelect;

function toDomain(row: Row): OwnTask {
  return {
    name: row.name,
    description: row.description,
    schedule: row.schedule,
    ...(row.timezone ? { timezone: row.timezone } : {}),
    ...(row.tools.length > 0 ? { tools: row.tools } : {}),
    brief: row.brief,
    version: row.updatedAt,
    createdAt: columnToDate(row.createdAt),
    updatedAt: columnToDate(row.updatedAt),
  };
}

export async function list(): Promise<OwnTask[]> {
  const rows = await db.select().from(ownTasks).orderBy(asc(ownTasks.name));
  return rows.map(toDomain);
}

export async function get(name: string): Promise<OwnTask | null> {
  const [row] = await db.select().from(ownTasks).where(eq(ownTasks.name, name));
  return row ? toDomain(row) : null;
}

export async function count(): Promise<number> {
  const [row] = await db.select({ n: countRows() }).from(ownTasks);
  return Number(row?.n ?? 0);
}

/** Store a validated task. Throws {@link ConflictError} if one of the owner's has the name. */
export async function create(task: TaskDefinition): Promise<OwnTask> {
  try {
    const [row] = await db
      .insert(ownTasks)
      .values({
        name: task.name,
        description: task.description,
        schedule: task.schedule,
        timezone: task.timezone ?? null,
        tools: task.tools ?? [],
        brief: task.brief,
        updatedAt: new Date().toISOString(),
      })
      .returning();
    return toDomain(row);
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError(`A task named "${task.name}" exists`);
    throw err;
  }
}

export type GuardedTaskUpdate =
  | { status: "updated"; removedGrants: string[] }
  | { status: "not_found" | "stale" };

/**
 * Replace a task's definition if it is still at `version`, and delete its grants, in one
 * transaction: a changed task starts with none (docs/GRANTS.md). The row is locked first, so a
 * concurrent change is reported `stale`, never overwritten.
 */
export async function updateIfUnchanged(
  task: TaskDefinition,
  version: string,
): Promise<GuardedTaskUpdate> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ updatedAt: ownTasks.updatedAt })
      .from(ownTasks)
      .where(eq(ownTasks.name, task.name))
      .for("update");
    if (!row) return { status: "not_found" as const };
    if (row.updatedAt !== version) return { status: "stale" as const };
    await tx
      .update(ownTasks)
      .set({
        description: task.description,
        schedule: task.schedule,
        timezone: task.timezone ?? null,
        tools: task.tools ?? [],
        brief: task.brief,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(ownTasks.name, task.name));
    const removed = await tx
      .delete(toolGrants)
      .where(and(eq(toolGrants.scopeKind, "task"), eq(toolGrants.scopeId, task.name)))
      .returning({ tool: toolGrants.tool });
    return { status: "updated" as const, removedGrants: removed.map((g) => g.tool).sort() };
  });
}
