/**
 * Which recorded writes the owner can undo, and how. A closed catalog keyed by tool name, like
 * the tool renderers: a tool not listed has no undo, so an MCP tool never does. A zero-import
 * leaf. See docs/TASKS.md.
 */

export interface UndoEntry {
  /** The transaction rows the write created, read from its result; [] when it wrote none. */
  createdTransactions(result: unknown): string[];
}

/** A one-row write's result: `{ ok: true, id }`. */
const oneCreatedRow: UndoEntry = {
  createdTransactions(result) {
    const r = result as { ok?: unknown; id?: unknown } | null;
    return r && r.ok === true && typeof r.id === "string" ? [r.id] : [];
  },
};

/** Each entry's undo deletes the rows it names, guarded against later edits. */
export const UNDO_CATALOG: Readonly<Record<string, UndoEntry>> = {
  log_expense: oneCreatedRow,
  log_from_document: oneCreatedRow,
};

export function undoFor(tool: string): UndoEntry | null {
  return Object.hasOwn(UNDO_CATALOG, tool) ? UNDO_CATALOG[tool] : null;
}
