import { isGatedTool } from "@/lib/agent/gatedTools";
import { undoFor } from "./undo";
import type { RunWrite, RunWriteView, UndoTarget } from "@/types/runWrite";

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

function money(r: Obj): string {
  const amount = typeof r.amount === "number" ? r.amount.toFixed(2) : str(r.amount);
  return [amount, str(r.currency)].filter(Boolean).join(" ");
}

/** One line in plain words. The result's values when it succeeded, else what was asked. */
export function describeWrite(tool: string, args: unknown, result: unknown): string {
  const a = obj(args);
  const failed = failureOf(result) !== null;
  const v = failed ? a : { ...a, ...obj(result) };
  const amount = money(v);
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
      default:
        return ["Called", "Tried to call", `${tool} on a connected server`];
    }
  })();
  return `${failed ? tried : done} ${what}`;
}

export function toRunWriteView(write: RunWrite): RunWriteView {
  const error = failureOf(write.result);
  const undoable = undoFor(write.tool) !== null && (write.targets?.length ?? 0) > 0;
  return {
    id: write.id,
    tool: write.tool,
    source: write.source,
    external: !isGatedTool(write.tool),
    summary: describeWrite(write.tool, write.args, write.result),
    ok: error === null,
    error,
    at: write.createdAt.toISOString(),
    undo: write.undoneAt ? "undone" : undoable ? "available" : "none",
    undoneAt: write.undoneAt?.toISOString() ?? null,
    args: write.args,
    result: write.result,
  };
}

export type UndoRefusal =
  | "not_found"
  | "not_undoable"
  | "already_undone"
  | "changed"
  | "already_deleted";

export type UndoResult =
  | { ok: true; write: RunWrite }
  | { ok: false; error: UndoRefusal; message: string };

export interface UndoDeps {
  getWrite(id: string): Promise<RunWrite | null>;
  /** The guarded delete: all rows at their versions, or none. */
  removeIfUnchanged(
    targets: UndoTarget[],
  ): Promise<{ status: "deleted" } | { status: "not_found" } | { status: "stale" }>;
  markUndone(id: string): Promise<boolean>;
}

const refuse = (error: UndoRefusal, message: string): UndoResult => ({ ok: false, error, message });

/**
 * The owner's undo of one write: deletes what it created only if nobody changed it since. Never
 * reachable from the agent: a route calls it on the owner's click.
 */
export async function undoWrite(
  deps: UndoDeps,
  runId: string,
  writeId: string,
): Promise<UndoResult> {
  const write = await deps.getWrite(writeId);
  if (!write || write.runId !== runId) return refuse("not_found", "This run has no such write.");
  if (write.undoneAt) return refuse("already_undone", "This write was already undone.");
  if (!undoFor(write.tool) || !write.targets?.length) {
    return refuse("not_undoable", "Cameron can't undo this write. Change it where it was made.");
  }

  const removed = await deps.removeIfUnchanged(write.targets);
  if (removed.status === "stale") {
    return refuse(
      "changed",
      "You changed this transaction after the run wrote it, so undo would delete your edit. " +
        "Nothing was deleted; delete it yourself if you meant to.",
    );
  }
  if (removed.status === "not_found") {
    const again = await deps.getWrite(writeId);
    if (again?.undoneAt) return refuse("already_undone", "This write was already undone.");
    return refuse("already_deleted", "This transaction was already deleted. Nothing to undo.");
  }
  await deps.markUndone(writeId);
  return { ok: true, write: (await deps.getWrite(writeId)) ?? write };
}
