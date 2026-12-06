import { describe, expect, it } from "vitest";
import {
  ALLOWANCE_WORDS,
  amountOf,
  originsOf,
  parseFilter,
  runKindsOf,
  succeeded,
  toActivityRun,
  toActivityWrite,
  wantsRuns,
} from "./view";
import type { ActivityWriteRow } from "@/types/activity";
import type { WriteRecord } from "@/types/writeRecord";

const record = (over: Partial<WriteRecord> = {}): WriteRecord => ({
  id: "w1",
  origin: "chat",
  runId: null,
  threadId: "t1",
  toolCallId: "c1",
  tool: "log_expense",
  allowance: "approved",
  args: { note: "Coffee", amount: 4.5, currency: "EUR" },
  result: { ok: true, id: "x", note: "Coffee", amount: 4.5, currency: "EUR", type: "expense" },
  targets: [{ id: "x", version: "v" }],
  before: null,
  createdAt: new Date("2026-12-01T10:00:00Z"),
  undoneAt: null,
  ...over,
});
const row = (over: Partial<ActivityWriteRow> = {}): ActivityWriteRow => ({
  record: record(),
  thread: { title: "Lunch" },
  run: null,
  ...over,
});

describe("succeeded", () => {
  it.each([
    [{ ok: true, id: "x" }, true],
    [null, true], // no result recorded: nothing says it failed
    ["plain text result", true],
    [{ ok: false, error: "stale" }, false],
    [{ error: "validation_required", message: "validate first" }, false],
    [{ ok: false, error: "tool_failed", message: "boom" }, false],
    [{ ok: false }, false],
  ])("%j -> %s", (result, expected) => {
    expect(succeeded(result)).toBe(expected);
  });
});

describe("filters", () => {
  it("reads the query, defaulting to everything", () => {
    expect(parseFilter(new URLSearchParams(""))).toEqual({ source: "all", changesOnly: false });
    expect(parseFilter(new URLSearchParams("source=email&changes=true"))).toEqual({
      source: "email",
      changesOnly: true,
    });
    expect(parseFilter(new URLSearchParams("source=bogus&changes=yes"))).toEqual({
      source: "all",
      changesOnly: false,
    });
  });

  it("maps a source to write origins and run kinds", () => {
    expect(originsOf("all")).toEqual(["chat", "task", "email"]);
    expect(originsOf("task")).toEqual(["task"]);
    expect(runKindsOf("all")).toEqual(["task", "channel"]);
    expect(runKindsOf("email")).toEqual(["channel"]);
    expect(runKindsOf("chat")).toEqual([]);
  });

  it("only changes to my data drops runs, keeps every write (memory too)", () => {
    expect(wantsRuns({ source: "all", changesOnly: true })).toBe(false);
    expect(wantsRuns({ source: "all", changesOnly: false })).toBe(true);
  });
});

describe("amountOf", () => {
  it("reads the logged amount from the result", () => {
    expect(
      amountOf("log_expense", { ok: true, amount: 4.5, currency: "eur", type: "expense" }),
    ).toEqual({
      value: 4.5,
      currency: "EUR",
      direction: "expense",
    });
    expect(
      amountOf("log_expense", { ok: true, amount: 100, currency: "USD", type: "income" })
        ?.direction,
    ).toBe("income");
    expect(
      amountOf("log_from_document", { ok: true, amount: 9, currency: "GBP", type: "income" })
        ?.direction,
    ).toBe("expense");
  });

  it.each([
    ["remember", { ok: true, amount: 5, currency: "EUR" }],
    ["import_transactions_csv", { ok: true, imported: 12, amount: 5, currency: "EUR" }],
    ["log_expense", { ok: false, error: "x", amount: 5, currency: "EUR" }],
    ["log_expense", { ok: true, amount: 5 }],
    ["log_expense", { ok: true, amount: 5, currency: "euros" }],
    ["log_expense", { ok: true, amount: "n/a", currency: "EUR" }],
    ["log_expense", null],
  ])("has none for %s %j", (tool, result) => {
    expect(amountOf(tool, result)).toBeNull();
  });
});

describe("toActivityWrite", () => {
  it("says what happened without the amount, and where from", () => {
    const w = toActivityWrite(row());
    expect(w.summary).toBe("Logged an expense: Coffee");
    expect(w.amount?.value).toBe(4.5);
    expect(w.from).toEqual({ label: "chat “Lunch”", href: "/thread/t1" });
    expect(w.undo).toBe("available");
    expect(ALLOWANCE_WORDS[w.allowance]).toBe("you approved");
  });

  it("gives a deleted chat no link", () => {
    expect(toActivityWrite(row({ thread: null })).from).toEqual({
      label: "a chat that was deleted",
      href: null,
    });
    expect(
      toActivityWrite(row({ record: record({ threadId: null }), thread: null })).from.href,
    ).toBeNull();
  });

  it("links a task or email write to its run", () => {
    const task = toActivityWrite(
      row({
        record: record({ origin: "task", runId: "r1" }),
        thread: null,
        run: { taskName: "digest", sourceKind: "task" },
      }),
    );
    expect(task.from).toEqual({ label: "task “digest”", href: "/tasks/runs/r1" });
    const email = toActivityWrite(
      row({
        record: record({ origin: "email", runId: "r2" }),
        run: { taskName: "email", sourceKind: "channel" },
      }),
    );
    expect(email.from).toEqual({ label: "an email message", href: "/tasks/runs/r2" });
    expect(
      toActivityWrite(row({ record: record({ origin: "task", runId: "r1" }), run: null })).from
        .href,
    ).toBeNull();
  });

  it("marks an undone write", () => {
    const w = toActivityWrite(
      row({ record: record({ undoneAt: new Date("2026-12-01T11:00:00Z") }) }),
    );
    expect(w.undo).toBe("undone");
    expect(w.undoneAt).toBe("2026-12-01T11:00:00.000Z");
  });

  describe("plain words per tool", () => {
    const line = (tool: string, args: unknown, result: unknown) =>
      toActivityWrite(row({ record: record({ tool, args, result, targets: null }) })).summary;

    it("built-in writes", () => {
      expect(line("create_category", { name: "Travel" }, { ok: true })).toBe(
        'Created the category "Travel"',
      );
      expect(line("set_config", { key: "currency", value: "EUR" }, { ok: true })).toBe(
        "Set currency to EUR",
      );
      expect(line("update_transaction", {}, { ok: true })).toBe("Changed a transaction");
      expect(line("import_transactions_csv", {}, { ok: true, imported: 12 })).toBe(
        "Imported 12 transactions from a CSV",
      );
      expect(
        line(
          "log_from_document",
          { merchant: "Pharmacy" },
          { ok: true, amount: 9, currency: "EUR" },
        ),
      ).toBe("Logged from a document: Pharmacy");
    });

    it("memory writes", () => {
      expect(line("remember", { title: "Coffee" }, { ok: true, memory: { title: "Coffee" } })).toBe(
        'Remembered "Coffee"',
      );
      expect(line("remember", {}, { ok: true, replaced: true, memory: { title: "Coffee" } })).toBe(
        'Updated the memory "Coffee"',
      );
      expect(line("forget", {}, { ok: true, forgotten: [{ title: "A" }, { title: "B" }] })).toBe(
        'Forgot "A", "B"',
      );
    });

    it("a connected server's tool, by its name", () => {
      const w = toActivityWrite(
        row({
          record: record({ tool: "mail_send", args: {}, result: { ok: true }, targets: null }),
        }),
      );
      expect(w.summary).toBe("Called mail_send on a connected server");
      expect(w.external).toBe(true);
      expect(w.undo).toBe("none");
      expect(toActivityWrite(row()).external).toBe(false);
    });
  });
});

describe("toActivityRun", () => {
  const base = {
    id: "r1",
    taskName: "digest",
    sourceKind: "task" as const,
    sourceRef: null,
    slot: new Date("2026-12-01T09:00:00Z"),
    trigger: "schedule" as const,
    status: "paused" as const,
    pauseReason: "approval",
    startedAt: new Date("2026-12-01T09:00:00Z"),
    attempts: 1,
  };

  it("carries the status, summary and a link to the run page", () => {
    expect(toActivityRun({ run: base, summary: "Found 9 invoices" })).toMatchObject({
      kind: "run",
      id: "r1",
      at: "2026-12-01T09:00:00.000Z",
      title: "digest",
      status: "paused",
      pauseReason: "approval",
      summary: "Found 9 invoices",
      href: "/tasks/runs/r1",
    });
  });

  it("names an email run as a message", () => {
    expect(
      toActivityRun({ run: { ...base, sourceKind: "channel", taskName: "email" }, summary: null })
        .title,
    ).toBe("email message");
  });
});
