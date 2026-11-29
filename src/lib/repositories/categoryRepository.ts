import { asc, eq } from "drizzle-orm";
import db from "@/lib/database/db";
import { columnToDate } from "@/lib/database/timestamps";
import { categories } from "@/lib/database/schema";
import { ConflictError, isUniqueViolation } from "@/lib/database/errors";
import type { Category } from "@/types/finance";

/**
 * Persistence for transaction categories. The ONLY ORM seam for categories — callers get
 * plain {@link Category} domain objects, never Drizzle rows.
 */

type CategoryRow = typeof categories.$inferSelect;

function toDomain(row: CategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    icon: row.icon,
    color: row.color,
    createdAt: columnToDate(row.createdAt),
    updatedAt: columnToDate(row.updatedAt),
  };
}

function now(): string {
  return new Date().toISOString();
}

export interface CreateCategoryInput {
  name: string;
  icon?: string | null;
  color?: string | null;
}

export async function list(): Promise<Category[]> {
  const rows = await db.select().from(categories).orderBy(asc(categories.name));
  return rows.map(toDomain);
}

export async function getById(id: string): Promise<Category | null> {
  const rows = await db.select().from(categories).where(eq(categories.id, id)).limit(1);
  return rows[0] ? toDomain(rows[0]) : null;
}

export async function getByName(name: string): Promise<Category | null> {
  const rows = await db.select().from(categories).where(eq(categories.name, name)).limit(1);
  return rows[0] ? toDomain(rows[0]) : null;
}

/** Create a category. Throws {@link ConflictError} if the name is taken. */
export async function create(input: CreateCategoryInput): Promise<Category> {
  const timestamp = now();
  try {
    const [row] = await db
      .insert(categories)
      .values({
        id: crypto.randomUUID(),
        name: input.name,
        icon: input.icon ?? null,
        color: input.color ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .returning();
    return toDomain(row);
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError("Category name already exists");
    throw err;
  }
}

/**
 * The category with this name, created if missing. Never throws on a concurrent create of the
 * same name: the loser reads the winner's row (parallel tool calls in one step, #95).
 */
export async function getOrCreate(name: string): Promise<{ category: Category; created: boolean }> {
  const existing = await getByName(name);
  if (existing) return { category: existing, created: false };
  const timestamp = now();
  const [row] = await db
    .insert(categories)
    .values({
      id: crypto.randomUUID(),
      name,
      icon: null,
      color: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .onConflictDoNothing({ target: categories.name })
    .returning();
  if (row) return { category: toDomain(row), created: true };
  const raced = await getByName(name);
  if (!raced) throw new Error(`Category "${name}" conflicted but could not be read back`);
  return { category: raced, created: false };
}

/** Delete a category. Returns true if a row was removed, false if it did not exist. */
export async function remove(id: string): Promise<boolean> {
  const rows = await db
    .delete(categories)
    .where(eq(categories.id, id))
    .returning({ id: categories.id });
  return rows.length > 0;
}
