import { describe, expect, it, vi } from "vitest";
import { describeWrite, toWriteRecordView, undoWrite, type UndoDeps } from "./writes";
import type { MemorySnapshot, WriteRecord } from "@/types/writeRecord";

type MemoryRestore =
  { status: "restored" } | { status: "title_taken"; title: string } | { status: "already_exists" };

const target = { id: "txn-1", version: "2026-11-29 10:00:00.000" };

const write = (over: Partial<WriteRecord> = {}): WriteRecord => ({
  id: "w1",
  origin: "task",
  runId: "run-1",
  threadId: "thread-1",
  toolCallId: "c1",
  tool: "log_expense",
  allowance: "granted",
  args: { note: "Coffee", amount: 4.5, currency: "EUR" },
  result: { ok: true, id: "txn-1", note: "Coffee", amount: 4.5, currency: "EUR", type: "expense" },
  targets: [target],
  before: null,
  model: null,
  createdAt: new Date("2026-11-29T10:00:00Z"),
  undoneAt: null,
  ...over,
});

function deps(stored: WriteRecord | null, removed: "deleted" | "not_found" | "stale" = "deleted") {
  let current = stored;
  const d = {
    getWrite: vi.fn(async () => current),
    removeIfUnchanged: vi.fn(async () => ({ status: removed })),
    markUndone: vi.fn(async () => {
      if (current) current = { ...current, undoneAt: new Date() };
      return true;
    }),
    restoreMemories: vi.fn(async () => ({ status: "restored" }) as MemoryRestore),
    memoriesFit: vi.fn(async () => true),
    removeMemoryIfUnchanged: vi.fn(async () => "deleted" as "deleted" | "not_found" | "stale"),
  } satisfies UndoDeps;
  return d;
}

describe("undoWrite", () => {
  it("deletes the created row at its recorded version, then marks the write undone", async () => {
    const d = deps(write());
    const result = await undoWrite(d, "w1", { runId: "run-1" });
    expect(result.ok).toBe(true);
    expect(d.removeIfUnchanged).toHaveBeenCalledWith([target]);
    expect(d.markUndone).toHaveBeenCalledWith("w1");
  });

  it("refuses a row the owner changed since, deleting nothing", async () => {
    const d = deps(write(), "stale");
    const result = await undoWrite(d, "w1", { runId: "run-1" });
    expect(result).toMatchObject({ ok: false, error: "changed" });
    expect(d.markUndone).not.toHaveBeenCalled();
  });

  it("refuses a row already deleted", async () => {
    const d = deps(write(), "not_found");
    expect(await undoWrite(d, "w1", { runId: "run-1" })).toMatchObject({
      ok: false,
      error: "already_deleted",
    });
    expect(d.markUndone).not.toHaveBeenCalled();
  });

  it("a second undo is a refusal, never a second delete", async () => {
    const d = deps(write({ undoneAt: new Date() }));
    expect(await undoWrite(d, "w1", { runId: "run-1" })).toMatchObject({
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
    expect(await undoWrite(d, "w1", { runId: "run-1" })).toMatchObject({ error: "already_undone" });
  });

  it("refuses a tool not in the catalog, even with targets", async () => {
    for (const tool of ["mail_send_message", "import_transactions_csv"]) {
      const d = deps(write({ tool }));
      expect(await undoWrite(d, "w1", { runId: "run-1" })).toMatchObject({ error: "not_undoable" });
      expect(d.removeIfUnchanged).not.toHaveBeenCalled();
    }
  });

  it("refuses a catalogued write that created nothing", async () => {
    const d = deps(write({ targets: null, result: { error: "already_logged" } }));
    expect(await undoWrite(d, "w1", { runId: "run-1" })).toMatchObject({ error: "not_undoable" });
  });

  it("refuses a write of another run", async () => {
    const d = deps(write({ runId: "run-2" }));
    expect(await undoWrite(d, "w1", { runId: "run-1" })).toMatchObject({ error: "not_found" });
    expect(await undoWrite(deps(null), "w1", { runId: "run-1" })).toMatchObject({
      error: "not_found",
    });
  });
});

describe("toWriteRecordView", () => {
  it("offers undo for a catalogued write with a target", () => {
    expect(toWriteRecordView(write())).toMatchObject({
      undo: "available",
      ok: true,
      external: false,
      summary: "Logged an expense: Coffee · 4.50 EUR",
    });
  });

  it("shows an undone write as undone", () => {
    expect(toWriteRecordView(write({ undoneAt: new Date() })).undo).toBe("undone");
  });

  it("gives an MCP write no undo and marks it external", () => {
    const view = toWriteRecordView(
      write({ tool: "mail_send_message", result: "sent", targets: null, args: {} }),
    );
    expect(view).toMatchObject({ undo: "none", external: true, ok: true });
    expect(view.summary).toBe("Used a connected tool: mail_send_message");
  });

  it("shows a reported failure with its message", () => {
    const view = toWriteRecordView(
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
      expect(text, file).not.toMatch(/undoWrite|writeRecordRepository|lib\/tasks\/writes/);
    }
  });
});

const memory: MemorySnapshot = {
  id: "m1",
  title: "Rent is paid on the 5th",
  content: "Treat the 5th as rent day.",
  sourceThreadId: "thread-1",
  createdAt: "2026-11-01T09:00:00.000Z",
  updatedAt: "2026-11-02T09:00:00.000Z",
};

const forgot = (over: Partial<WriteRecord> = {}) =>
  write({
    tool: "forget",
    origin: "chat",
    runId: null,
    allowance: "ungated",
    args: { ids: ["m1"] },
    result: { ok: true, forgotten: [{ id: "m1", title: memory.title }], missing: [] },
    targets: null,
    before: { memories: [memory] },
    ...over,
  });

const remembered = (over: Partial<WriteRecord> = {}) =>
  write({
    tool: "remember",
    allowance: "ungated",
    args: { title: memory.title, content: memory.content },
    result: { ok: true, replaced: false, memory: { id: "m1", title: memory.title } },
    targets: [{ id: "m1", version: memory.updatedAt }],
    ...over,
  });

describe("memory writes in words", () => {
  it("says what was forgotten and remembered", () => {
    expect(toWriteRecordView(forgot())).toMatchObject({
      summary: 'Forgot "Rent is paid on the 5th"',
      undo: "available",
      external: false,
      origin: "chat",
      allowance: "ungated",
    });
    expect(toWriteRecordView(remembered()).summary).toBe('Remembered "Rent is paid on the 5th"');
    expect(
      describeWrite("remember", {}, { ok: true, replaced: true, memory: { title: "T" } }),
    ).toBe('Updated the memory "T"');
  });

  it("offers no undo for a forget with no snapshot, or a replaced remember", () => {
    expect(toWriteRecordView(forgot({ before: null })).undo).toBe("none");
    expect(toWriteRecordView(remembered({ targets: null })).undo).toBe("none");
  });
});

describe("undoing a forget", () => {
  it("puts the memory back from its snapshot, then marks the write undone", async () => {
    const d = deps(forgot());
    expect(await undoWrite(d, "w1")).toMatchObject({ ok: true });
    expect(d.restoreMemories).toHaveBeenCalledWith([memory]);
    expect(d.markUndone).toHaveBeenCalledWith("w1");
  });

  it("refuses when a memory holds the title now, and says which", async () => {
    const d = deps(forgot());
    d.restoreMemories.mockResolvedValue({ status: "title_taken", title: memory.title });
    const result = await undoWrite(d, "w1");
    expect(result).toMatchObject({ ok: false, error: "title_taken" });
    expect(!result.ok && result.message).toContain(memory.title);
    expect(d.markUndone).not.toHaveBeenCalled();
  });

  it("refuses at the memory limit, and when the memory is already back", async () => {
    const full = deps(forgot());
    full.memoriesFit.mockResolvedValue(false);
    expect(await undoWrite(full, "w1")).toMatchObject({ error: "memory_full" });
    expect(full.restoreMemories).not.toHaveBeenCalled();

    const back = deps(forgot());
    back.restoreMemories.mockResolvedValue({ status: "already_exists" });
    expect(await undoWrite(back, "w1")).toMatchObject({ error: "already_exists" });
  });
});

describe("undoing a remember", () => {
  it("deletes the memory at its recorded version", async () => {
    const d = deps(remembered());
    expect(await undoWrite(d, "w1")).toMatchObject({ ok: true });
    expect(d.removeMemoryIfUnchanged).toHaveBeenCalledWith("m1", memory.updatedAt);
  });

  it("refuses a memory changed since, and one already gone", async () => {
    const stale = deps(remembered());
    stale.removeMemoryIfUnchanged.mockResolvedValue("stale");
    expect(await undoWrite(stale, "w1")).toMatchObject({ error: "changed" });
    expect(stale.markUndone).not.toHaveBeenCalled();

    const gone = deps(remembered());
    gone.removeMemoryIfUnchanged.mockResolvedValue("not_found");
    expect(await undoWrite(gone, "w1")).toMatchObject({ error: "already_deleted" });
  });
});

describe("undo by write id", () => {
  it("undoes a chat write the same way as a run's, with no run to match", async () => {
    const chat = write({ origin: "chat", runId: null, threadId: "t9", allowance: "approved" });
    const d = deps(chat);
    expect(await undoWrite(d, "w1")).toMatchObject({ ok: true });
    expect(d.removeIfUnchanged).toHaveBeenCalledWith([target]);
    // A run's page can't reach a chat write.
    expect(await undoWrite(deps(chat), "w1", { runId: "run-1" })).toMatchObject({
      error: "not_found",
    });
  });

  it("refuses a chat write the owner edited since", async () => {
    const d = deps(write({ origin: "chat", runId: null }), "stale");
    expect(await undoWrite(d, "w1")).toMatchObject({ error: "changed" });
  });
});
