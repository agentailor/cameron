/**
 * The activity list is writes and runs merged, newest first, ordered by (time, kind, id) all
 * descending. A zero-import leaf. See docs/ARCHITECTURE.md (Activity).
 */

export type ActivityKind = "run" | "write";

export interface ActivityCursor {
  /** ISO time of the last item on the page. */
  at: string;
  kind: ActivityKind;
  id: string;
}

const KINDS: readonly string[] = ["run", "write"];

/** `<iso>~<kind>~<id>`. Ids are uuids and ISO times have no `~`. */
export function formatCursor(c: ActivityCursor): string {
  return `${c.at}~${c.kind}~${c.id}`;
}

/** Null for anything that isn't one `formatCursor` made. */
export function parseCursor(value: string | null | undefined): ActivityCursor | null {
  if (!value) return null;
  const parts = value.split("~");
  if (parts.length !== 3) return null;
  const [at, kind, id] = parts;
  if (!id || !KINDS.includes(kind) || Number.isNaN(new Date(at).getTime())) return null;
  return { at: new Date(at).toISOString(), kind: kind as ActivityKind, id };
}

/**
 * What one source (all of one kind) may return after the cursor. `lt`: times before it;
 * `lte`: also the same time, since this kind sorts below the cursor's at a tie; `tuple`: the same
 * kind, so (time, id) decides.
 */
export type Bound =
  | { mode: "lt"; at: string }
  | { mode: "lte"; at: string }
  | { mode: "tuple"; at: string; id: string };

export function boundFor(kind: ActivityKind, cursor: ActivityCursor | null): Bound | null {
  if (!cursor) return null;
  if (kind === cursor.kind) return { mode: "tuple", at: cursor.at, id: cursor.id };
  return kind < cursor.kind ? { mode: "lte", at: cursor.at } : { mode: "lt", at: cursor.at };
}
