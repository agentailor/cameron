import { describe, expect, it } from "vitest";
import { UNDO_CATALOG, undoFor } from "./undo";
import { GATED_TOOL_NAMES } from "@/lib/agent/gatedTools";
import { listCapabilities } from "@/lib/agent/capabilities";

describe("UNDO_CATALOG", () => {
  it("only names registered built-in writes", () => {
    const registered = new Set(listCapabilities().map((c) => c.name));
    for (const name of Object.keys(UNDO_CATALOG)) {
      expect(registered.has(name), name).toBe(true);
      expect((GATED_TOOL_NAMES as readonly string[]).includes(name), name).toBe(true);
    }
  });

  it("is exactly the one-row writes in this release", () => {
    expect(Object.keys(UNDO_CATALOG).sort()).toEqual(["log_expense", "log_from_document"]);
  });

  it("has no undo for anything unlisted: other writes, MCP tools, prototype names", () => {
    for (const name of ["import_transactions_csv", "set_config", "mail_send", "constructor"]) {
      expect(undoFor(name)).toBeNull();
    }
  });

  it("reads the created row from a successful result only", () => {
    const entry = undoFor("log_expense")!;
    expect(entry.createdTransactions({ ok: true, id: "t1" })).toEqual(["t1"]);
    expect(entry.createdTransactions({ error: "already_logged", transactionId: "t1" })).toEqual([]);
    expect(entry.createdTransactions("text")).toEqual([]);
    expect(entry.createdTransactions(null)).toEqual([]);
  });
});
