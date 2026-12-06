import { formatCursor, type ActivityCursor, type ActivityKind } from "./cursor";

/** Pure: two newest-first lists into one page. See docs/ARCHITECTURE.md (Activity). */

export interface Keyed {
  kind: ActivityKind;
  id: string;
  at: string;
}

/** Descending by (time, kind, id): the order the list and the cursor share. */
export function compareDesc(a: Keyed, b: Keyed): number {
  if (a.at !== b.at) return a.at < b.at ? 1 : -1;
  if (a.kind !== b.kind) return a.kind < b.kind ? 1 : -1;
  if (a.id !== b.id) return a.id < b.id ? 1 : -1;
  return 0;
}

/**
 * Each source gives up to `limit + 1` items after the cursor; the page is the first `limit` of
 * the merge, and there is a next page when anything was left over.
 */
export function mergePage<T extends Keyed>(
  sources: T[][],
  limit: number,
): { items: T[]; nextCursor: string | null } {
  const all = sources.flat().sort(compareDesc);
  const items = all.slice(0, limit);
  const last = items[items.length - 1];
  const more = all.length > limit && last !== undefined;
  const cursor: ActivityCursor | null = more ? { at: last.at, kind: last.kind, id: last.id } : null;
  return { items, nextCursor: cursor ? formatCursor(cursor) : null };
}
