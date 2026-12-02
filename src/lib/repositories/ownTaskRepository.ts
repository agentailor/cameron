import { asc, count as countRows, eq } from "drizzle-orm";
import type { TaskDefinition } from "@agentailor/agent-tasks";
import db from "@/lib/database/db";
import { ownTasks } from "@/lib/database/schema";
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
