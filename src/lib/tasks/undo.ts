/**
 * Which recorded writes the owner can undo, and how. A closed catalog keyed by tool name, like
 * the tool renderers: a tool not listed has no undo, so an MCP tool never does. A zero-import
 * leaf. See docs/TASKS.md.
 */

export type UndoEntry =
  /** Deletes the transaction rows the write created, guarded against later edits. */
  | { kind: "transactions"; createdTransactions(result: unknown): string[] }
  /** Puts back the memories a `forget` deleted, from the record's snapshot. */
  | { kind: "restore_memories" }
  /** Deletes the memory a `remember` created, if it is unchanged since. */
  | { kind: "delete_memory" };

/** A one-row write's result: `{ ok: true, id }`. */
const oneCreatedRow: UndoEntry = {
  kind: "transactions",
  createdTransactions(result) {
    const r = result as { ok?: unknown; id?: unknown } | null;
    return r && r.ok === true && typeof r.id === "string" ? [r.id] : [];
  },
};

export const UNDO_CATALOG: Readonly<Record<string, UndoEntry>> = {
  log_expense: oneCreatedRow,
  log_from_document: oneCreatedRow,
  forget: { kind: "restore_memories" },
  remember: { kind: "delete_memory" },
};

export function undoFor(tool: string): UndoEntry | null {
  return Object.hasOwn(UNDO_CATALOG, tool) ? UNDO_CATALOG[tool] : null;
}

/** The transaction ids a write created, [] for a tool that creates none. */
export function createdTransactionsOf(tool: string, result: unknown): string[] {
  const entry = undoFor(tool);
  return entry?.kind === "transactions" ? entry.createdTransactions(result) : [];
}
