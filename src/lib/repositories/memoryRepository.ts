import { and, asc, count as countRows, eq, inArray, sql } from "drizzle-orm";
import db from "@/lib/database/db";
import { columnToDate, toColumnTimestamp } from "@/lib/database/timestamps";
import { memories } from "@/lib/database/schema";
import { isUniqueViolation } from "@/lib/database/errors";
import type { MemorySnapshot } from "@/types/writeRecord";
import type {
  CreateMemoryInput,
  CreateMemoryResult,
  Memory,
  UpdateMemoryResult,
} from "@/types/memory";

/**
 * Persistence for remembered preferences. The ONLY ORM seam for the `memory` table — callers get
 * plain {@link Memory} domain objects, never Drizzle rows.
 *
 * Limits (length, how many) are the tool's, so this layer stays a dumb store.
 */

type MemoryRow = typeof memories.$inferSelect;

function toDomain(row: MemoryRow): Memory {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    sourceThreadId: row.sourceThreadId,
    createdAt: columnToDate(row.createdAt),
    updatedAt: columnToDate(row.updatedAt),
  };
}

/** Oldest first, so the prompt's list only changes at the end when a memory is added. */
export async function list(): Promise<Memory[]> {
  const rows = await db.select().from(memories).orderBy(asc(memories.createdAt), asc(memories.id));
  return rows.map(toDomain);
}

/** The memories with these ids that exist; the caller reports the rest by id. */
export async function getMany(ids: string[]): Promise<Memory[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select()
    .from(memories)
    .where(inArray(memories.id, ids))
    .orderBy(asc(memories.createdAt), asc(memories.id));
  return rows.map(toDomain);
}

export async function getByTitle(title: string): Promise<Memory | null> {
  const rows = await db
    .select()
    .from(memories)
    .where(eq(sql`lower(${memories.title})`, title.toLowerCase()))
    .limit(1);
  return rows[0] ? toDomain(rows[0]) : null;
}

export async function count(): Promise<number> {
  const [row] = await db.select({ n: countRows() }).from(memories);
  return row?.n ?? 0;
}

/** Save a memory. A title already taken (ignoring case) returns the memory holding it. */
export async function create(input: CreateMemoryInput): Promise<CreateMemoryResult> {
  const timestamp = new Date().toISOString();
  try {
    const [row] = await db
      .insert(memories)
      .values({
        id: crypto.randomUUID(),
        title: input.title,
        content: input.content,
        sourceThreadId: input.sourceThreadId ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .returning();
    return { ok: true, memory: toDomain(row) };
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const existing = await getByTitle(input.title);
    // Deleted between the insert and the lookup: vanishingly rare, so surface it.
    if (!existing) throw err;
    return { ok: false, reason: "duplicate_title", existing };
  }
}

/**
 * Replace a memory's title and content in place, keeping its id and where it was saved. A title
 * held by ANOTHER memory returns that one; renaming a memory to its own title (any case) is fine.
 */
export async function update(
  id: string,
  input: { title: string; content: string },
): Promise<UpdateMemoryResult> {
  try {
    const [row] = await db
      .update(memories)
      .set({ title: input.title, content: input.content, updatedAt: new Date().toISOString() })
      .where(eq(memories.id, id))
      .returning();
    return row ? { ok: true, memory: toDomain(row) } : { ok: false, reason: "not_found" };
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const existing = await getByTitle(input.title);
    if (!existing) throw err;
    return { ok: false, reason: "duplicate_title", existing };
  }
}

/** Delete these memories. Returns the ones actually removed; the caller reports the rest. */
export async function removeMany(ids: string[]): Promise<Pick<Memory, "id" | "title">[]> {
  if (ids.length === 0) return [];
  return db
    .delete(memories)
    .where(inArray(memories.id, ids))
    .returning({ id: memories.id, title: memories.title });
}

export type RestoreMemoriesResult =
  | { status: "restored" }
  | { status: "title_taken"; title: string }
  | { status: "already_exists" };

/**
 * Put deleted memories back as they were (id, text, dates), all or none. Refused, writing
 * nothing, when a memory now holds one of the titles (ignoring case) or ids.
 */
export async function restoreMany(snapshots: MemorySnapshot[]): Promise<RestoreMemoriesResult> {
  try {
    return await db.transaction(async (tx) => {
      for (const m of snapshots) {
        const [taken] = await tx
          .select({ id: memories.id })
          .from(memories)
          .where(eq(sql`lower(${memories.title})`, m.title.toLowerCase()))
          .limit(1);
        if (taken) {
          return taken.id === m.id
            ? ({ status: "already_exists" } as const)
            : ({ status: "title_taken", title: m.title } as const);
        }
        await tx.insert(memories).values({
          id: m.id,
          title: m.title,
          content: m.content,
          sourceThreadId: m.sourceThreadId,
          createdAt: toColumnTimestamp(m.createdAt)!,
          updatedAt: toColumnTimestamp(m.updatedAt)!,
        });
      }
      return { status: "restored" } as const;
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // Raced with a save of the same title, or the id is back already.
    return { status: "already_exists" };
  }
}

/** Delete a memory only if it is still at `version` (its `updatedAt`, as ISO). */
export async function removeIfUnchanged(
  id: string,
  version: string,
): Promise<"deleted" | "not_found" | "stale"> {
  const at = toColumnTimestamp(version);
  if (!at) return "stale";
  const removed = await db
    .delete(memories)
    .where(and(eq(memories.id, id), eq(memories.updatedAt, at)))
    .returning({ id: memories.id });
  if (removed.length > 0) return "deleted";
  return (await getMany([id])).length > 0 ? "stale" : "not_found";
}
