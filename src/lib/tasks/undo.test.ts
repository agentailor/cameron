import { describe, expect, it } from "vitest";
import { UNDO_CATALOG, createdTransactionsOf, undoFor } from "./undo";
import { ANNOUNCED_TOOL_NAMES, GATED_TOOL_NAMES } from "@/lib/agent/gatedTools";
import { listCapabilities } from "@/lib/agent/capabilities";

describe("UNDO_CATALOG", () => {
  it("only names registered built-in writes", () => {
    const registered = new Set(listCapabilities().map((c) => c.name));
    for (const name of Object.keys(UNDO_CATALOG)) {
      expect(registered.has(name), name).toBe(true);
      const known = [...GATED_TOOL_NAMES, ...ANNOUNCED_TOOL_NAMES] as readonly string[];
      expect(known.includes(name), name).toBe(true);
    }
  });

  it("is exactly the one-row writes and the memory tools in this release", () => {
    expect(Object.keys(UNDO_CATALOG).sort()).toEqual([
      "forget",
      "log_expense",
      "log_from_document",
      "remember",
    ]);
    expect(UNDO_CATALOG.forget).toEqual({ kind: "restore_memories" });
    expect(UNDO_CATALOG.remember).toEqual({ kind: "delete_memory" });
  });

  it("has no undo for anything unlisted: other writes, MCP tools, prototype names", () => {
    for (const name of ["import_transactions_csv", "set_config", "mail_send", "constructor"]) {
      expect(undoFor(name)).toBeNull();
    }
  });

  it("reads the created row from a successful result only", () => {
    const created = (r: unknown) => createdTransactionsOf("log_expense", r);
    expect(created({ ok: true, id: "t1" })).toEqual(["t1"]);
    expect(created({ error: "already_logged", transactionId: "t1" })).toEqual([]);
    expect(created("text")).toEqual([]);
    expect(created(null)).toEqual([]);
    // A memory tool creates no transaction, whatever its result says.
    expect(createdTransactionsOf("remember", { ok: true, id: "t1" })).toEqual([]);
  });
});
