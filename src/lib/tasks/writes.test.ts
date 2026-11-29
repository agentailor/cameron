import { describe, expect, it, vi } from "vitest";
import { describeWrite, toRunWriteView, undoWrite, type UndoDeps } from "./writes";
import type { RunWrite } from "@/types/runWrite";

const target = { id: "txn-1", version: "2026-11-29 10:00:00.000" };

const write = (over: Partial<RunWrite> = {}): RunWrite => ({
  id: "w1",
  runId: "run-1",
  toolCallId: "c1",
  tool: "log_expense",
  source: "granted",
  args: { note: "Coffee", amount: 4.5, currency: "EUR" },
  result: { ok: true, id: "txn-1", note: "Coffee", amount: 4.5, currency: "EUR", type: "expense" },
  targets: [target],
  createdAt: new Date("2026-11-29T10:00:00Z"),
  undoneAt: null,
  ...over,
});

function deps(stored: RunWrite | null, removed: "deleted" | "not_found" | "stale" = "deleted") {
  let current = stored;
  const d = {
    getWrite: vi.fn(async () => current),
    removeIfUnchanged: vi.fn(async () => ({ status: removed })),
    markUndone: vi.fn(async () => {
      if (current) current = { ...current, undoneAt: new Date() };
      return true;
    }),
  } satisfies UndoDeps;
  return d;
}

describe("undoWrite", () => {
  it("deletes the created row at its recorded version, then marks the write undone", async () => {
    const d = deps(write());
    const result = await undoWrite(d, "run-1", "w1");
    expect(result.ok).toBe(true);
    expect(d.removeIfUnchanged).toHaveBeenCalledWith([target]);
    expect(d.markUndone).toHaveBeenCalledWith("w1");
  });

  it("refuses a row the owner changed since, deleting nothing", async () => {
    const d = deps(write(), "stale");
    const result = await undoWrite(d, "run-1", "w1");
    expect(result).toMatchObject({ ok: false, error: "changed" });
    expect(d.markUndone).not.toHaveBeenCalled();
  });

  it("refuses a row already deleted", async () => {
    const d = deps(write(), "not_found");
    expect(await undoWrite(d, "run-1", "w1")).toMatchObject({
      ok: false,
      error: "already_deleted",
    });
    expect(d.markUndone).not.toHaveBeenCalled();
  });

  it("a second undo is a refusal, never a second delete", async () => {
    const d = deps(write({ undoneAt: new Date() }));
    expect(await undoWrite(d, "run-1", "w1")).toMatchObject({
      ok: false,
      error: "already_undone",
    });
    expect(d.removeIfUnchanged).not.toHaveBeenCalled();
  });

  it("a concurrent undo that lost the race reads as already undone", async () => {
    const d = deps(write(), "not_found");
    d.getWrite
      .mockResolvedValueOnce(write())
      .mockResolvedValueOnce(write({ undoneAt: new Date() }));
    expect(await undoWrite(d, "run-1", "w1")).toMatchObject({ error: "already_undone" });
  });

  it("refuses a tool not in the catalog, even with targets", async () => {
    for (const tool of ["mail_send_message", "import_transactions_csv"]) {
      const d = deps(write({ tool }));
      expect(await undoWrite(d, "run-1", "w1")).toMatchObject({ error: "not_undoable" });
      expect(d.removeIfUnchanged).not.toHaveBeenCalled();
    }
  });

  it("refuses a catalogued write that created nothing", async () => {
    const d = deps(write({ targets: null, result: { error: "already_logged" } }));
    expect(await undoWrite(d, "run-1", "w1")).toMatchObject({ error: "not_undoable" });
  });

  it("refuses a write of another run", async () => {
    const d = deps(write({ runId: "run-2" }));
    expect(await undoWrite(d, "run-1", "w1")).toMatchObject({ error: "not_found" });
    expect(await undoWrite(deps(null), "run-1", "w1")).toMatchObject({ error: "not_found" });
  });
});

describe("toRunWriteView", () => {
  it("offers undo for a catalogued write with a target", () => {
    expect(toRunWriteView(write())).toMatchObject({
      undo: "available",
      ok: true,
      external: false,
      summary: "Logged an expense: Coffee · 4.50 EUR",
    });
  });

  it("shows an undone write as undone", () => {
    expect(toRunWriteView(write({ undoneAt: new Date() })).undo).toBe("undone");
  });

  it("gives an MCP write no undo and marks it external", () => {
    const view = toRunWriteView(
      write({ tool: "mail_send_message", result: "sent", targets: null, args: {} }),
    );
    expect(view).toMatchObject({ undo: "none", external: true, ok: true });
    expect(view.summary).toBe("Called mail_send_message on a connected server");
  });

  it("shows a reported failure with its message", () => {
    const view = toRunWriteView(
      write({ result: { ok: false, error: "tool_failed", message: "db down" }, targets: null }),
    );
    expect(view).toMatchObject({ ok: false, error: "db down", undo: "none" });
  });
});

describe("describeWrite", () => {
  it("falls back to the arguments when the write failed", () => {
    expect(describeWrite("log_expense", { note: "Taxi" }, { error: "x" })).toBe(
      "Tried to log an expense: Taxi",
    );
  });

  it("names a document's merchant", () => {
    expect(
      describeWrite(
        "log_from_document",
        {},
        { ok: true, merchant: "ACME", amount: 12, currency: "USD" },
      ),
    ).toBe("Logged from a document: ACME · 12.00 USD");
  });
});

describe("the undo is the owner's alone", () => {
  it("no agent tool reaches the undo or the write record", async () => {
    const { readdir, readFile } = await import("node:fs/promises");
    const dir = new URL("../agent/tools/", import.meta.url);
    for (const file of await readdir(dir)) {
      const text = await readFile(new URL(file, dir), "utf8");
      expect(text, file).not.toMatch(/undoWrite|runWriteRepository|lib\/tasks\/writes/);
    }
  });
});
