import { isConnectedTool } from "@/lib/agent/gatedTools";
import { undoFor } from "./undo";
import type { MemorySnapshot, UndoTarget, WriteRecord, WriteRecordView } from "@/types/writeRecord";

/** Pure: what a recorded write did, and the owner's undo of one. See docs/TASKS.md. */

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** A failure the tool reported: `ok: false` or an `error` code. */
export function failureOf(result: unknown): string | null {
  const r = obj(result);
  if (r.ok !== false && typeof r.error !== "string") return null;
  return str(r.message) ?? str(r.error) ?? "the tool reported a failure";
}

const result_replaced = (result: unknown) => obj(result).replaced === true;

function forgottenTitles(result: unknown): string[] {
  const list = obj(result).forgotten;
  return Array.isArray(list)
    ? list.map((m) => str(obj(m).title)).filter((t): t is string => t !== null)
    : [];
}

function money(r: Obj): string {
  const amount = typeof r.amount === "number" ? r.amount.toFixed(2) : str(r.amount);
  return [amount, str(r.currency)].filter(Boolean).join(" ");
}

/** "1 connected tool call": how a count names them, never as writes. */
export const connectedCalls = (n: number) => `${n} connected tool call${n === 1 ? "" : "s"}`;

/** One line in plain words. The result's values when it succeeded, else what was asked. */
export function describeWrite(
  tool: string,
  args: unknown,
  result: unknown,
  options: { amount?: boolean } = {},
): string {
  const a = obj(args);
  const failed = failureOf(result) !== null;
  const v = failed ? a : { ...a, ...obj(result) };
  const amount = options.amount === false ? "" : money(v);
  // [done, tried]: a failed write must not read as done.
  const [done, tried, what] = ((): [string, string, string] => {
    switch (tool) {
      case "log_expense":
        return [
          "Logged",
          "Tried to log",
          `${v.type === "income" ? "income" : "an expense"}: ${str(v.note) ?? "no note"}${amount ? ` · ${amount}` : ""}`,
        ];
      case "log_from_document":
        return [
          "Logged",
          "Tried to log",
          `from a document: ${str(v.merchant) ?? str(v.note) ?? "no note"}${amount ? ` · ${amount}` : ""}`,
        ];
      case "create_category":
        return ["Created", "Tried to create", `the category "${str(a.name) ?? "?"}"`];
      case "set_config":
        return ["Set", "Tried to set", `${str(a.key) ?? "a setting"} to ${String(a.value ?? "?")}`];
      case "update_transaction":
        return ["Changed", "Tried to change", "a transaction"];
      case "import_transactions_csv": {
        const n = obj(result).imported;
        return [
          "Imported",
          "Tried to import",
          typeof n === "number" ? `${n} transactions from a CSV` : "a CSV",
        ];
      }
      case "remember":
        return [
          result_replaced(result) ? "Updated the memory" : "Remembered",
          "Tried to remember",
          `"${str(obj(obj(result).memory).title) ?? str(a.title) ?? "?"}"`,
        ];
      case "forget": {
        const titles = forgottenTitles(result);
        return [
          "Forgot",
          "Tried to forget",
          titles.length > 0 ? titles.map((t) => `"${t}"`).join(", ") : "a memory",
        ];
      }
      default:
        // Not "wrote": it may only have read something.
        return ["Used", "Tried to use", `a connected tool: ${tool}`];
    }
  })();
  return `${failed ? tried : done} ${what}`;
}

/** Whether the catalog has an undo for this record, with what it needs recorded. */
function hasUndo(write: WriteRecord): boolean {
  const entry = undoFor(write.tool);
  if (!entry) return false;
  return entry.kind === "restore_memories"
    ? (write.before?.memories.length ?? 0) > 0
    : (write.targets?.length ?? 0) > 0;
}

export function toWriteRecordView(write: WriteRecord): WriteRecordView {
  const error = failureOf(write.result);
  return {
    id: write.id,
    tool: write.tool,
    origin: write.origin,
    allowance: write.allowance,
    external: isConnectedTool(write.tool),
    summary: describeWrite(write.tool, write.args, write.result),
    ok: error === null,
    error,
    at: write.createdAt.toISOString(),
    undo: write.undoneAt ? "undone" : hasUndo(write) ? "available" : "none",
    undoneAt: write.undoneAt?.toISOString() ?? null,
    model: write.model,
    args: write.args,
    result: write.result,
  };
}

export type UndoRefusal =
  | "not_found"
  | "not_undoable"
  | "already_undone"
  | "changed"
  | "already_deleted"
  | "title_taken"
  | "already_exists"
  | "memory_full";

export type UndoResult =
  { ok: true; write: WriteRecord } | { ok: false; error: UndoRefusal; message: string };

export interface UndoDeps {
  getWrite(id: string): Promise<WriteRecord | null>;
  /** The guarded delete: all rows at their versions, or none. */
  removeIfUnchanged(
    targets: UndoTarget[],
  ): Promise<{ status: "deleted" } | { status: "not_found" } | { status: "stale" }>;
  markUndone(id: string): Promise<boolean>;
  /** Puts deleted memories back, all or none. */
  restoreMemories(
    snapshots: MemorySnapshot[],
  ): Promise<
    { status: "restored" } | { status: "title_taken"; title: string } | { status: "already_exists" }
  >;
  /** True when this many more memories fit under the limit. */
  memoriesFit(more: number): Promise<boolean>;
  /** Deletes a memory only if it is still at the recorded version. */
  removeMemoryIfUnchanged(id: string, version: string): Promise<"deleted" | "not_found" | "stale">;
}

const refuse = (error: UndoRefusal, message: string): UndoResult => ({ ok: false, error, message });

/**
 * The owner's undo of one write: removes what it created, or puts back what it deleted, only if
 * nobody changed it since. Never reachable from the agent: a route calls it on the owner's click.
 * `runId` limits it to one run's writes (the run page); omit it to undo any write by id.
 */
export async function undoWrite(
  deps: UndoDeps,
  writeId: string,
  scope: { runId?: string } = {},
): Promise<UndoResult> {
  const write = await deps.getWrite(writeId);
  if (!write || (scope.runId !== undefined && write.runId !== scope.runId)) {
    return refuse("not_found", "There is no such write.");
  }
  if (write.undoneAt) return refuse("already_undone", "This write was already undone.");
  const entry = undoFor(write.tool);
  if (!entry || !hasUndo(write)) {
    return refuse("not_undoable", "Cameron can't undo this write. Change it where it was made.");
  }

  const done = async (): Promise<UndoResult> => {
    await deps.markUndone(writeId);
    return { ok: true, write: (await deps.getWrite(writeId)) ?? write };
  };
  const alreadyUndone = async () =>
    (await deps.getWrite(writeId))?.undoneAt ? refuse("already_undone", "Already undone.") : null;

  if (entry.kind === "restore_memories") {
    const memories = write.before?.memories ?? [];
    if (!(await deps.memoriesFit(memories.length))) {
      return refuse(
        "memory_full",
        "Cameron is at its memory limit, so these can't come back. Forget one that no longer applies first.",
      );
    }
    const restored = await deps.restoreMemories(memories);
    if (restored.status === "title_taken") {
      return refuse(
        "title_taken",
        `A memory titled "${restored.title}" exists now, so this one wasn't restored. ` +
          "Forget or rename that one first.",
      );
    }
    if (restored.status === "already_exists") {
      return (
        (await alreadyUndone()) ??
        refuse("already_exists", "A memory with this id is already back. Nothing to restore.")
      );
    }
    return done();
  }

  if (entry.kind === "delete_memory") {
    const target = write.targets![0];
    const removed = await deps.removeMemoryIfUnchanged(target.id, target.version);
    if (removed === "stale") {
      return refuse(
        "changed",
        "This memory was changed after it was saved, so undo would delete that change. " +
          "Nothing was deleted; forget it yourself if you meant to.",
      );
    }
    if (removed === "not_found") {
      return (
        (await alreadyUndone()) ??
        refuse("already_deleted", "This memory was already deleted. Nothing to undo.")
      );
    }
    return done();
  }

  const removed = await deps.removeIfUnchanged(write.targets!);
  if (removed.status === "stale") {
    return refuse(
      "changed",
      "You changed this transaction after it was written, so undo would delete your edit. " +
        "Nothing was deleted; delete it yourself if you meant to.",
    );
  }
  if (removed.status === "not_found") {
    return (
      (await alreadyUndone()) ??
      refuse("already_deleted", "This transaction was already deleted. Nothing to undo.")
    );
  }
  return done();
}
