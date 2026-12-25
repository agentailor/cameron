import { describe, expect, it } from "vitest";
import type { TaskView } from "@/types/task";
import type { AppRun } from "@/lib/repositories/taskRepository";
import { comingUpOf, countWrites, homeHeaderOf, pendingAmountOf, toHomeRun } from "./home";

describe("countWrites", () => {
  it("counts successes, granted successes and failures per run", () => {
    const counts = countWrites([
      { runId: "a", tool: "log_expense", allowance: "granted", result: { ok: true } },
      { runId: "a", tool: "log_expense", allowance: "approved", result: {} },
      { runId: "a", tool: "log_expense", allowance: "granted", result: { ok: false } },
      { runId: "a", tool: "log_expense", allowance: "granted", result: { error: "tool_failed" } },
      { runId: "b", tool: "log_expense", allowance: "granted", result: {} },
    ]);
    expect(counts.get("a")).toEqual({ written: 2, connected: 0, granted: 1, failed: 2 });
    expect(counts.get("b")).toEqual({ written: 1, connected: 0, granted: 1, failed: 0 });
    expect(counts.has("c")).toBe(false);
  });

  it("counts connected tools apart from Cameron's own writes", () => {
    const counts = countWrites([
      { runId: "a", tool: "mail_search", allowance: "granted", result: {} },
      { runId: "a", tool: "mail_search", allowance: "approved", result: {} },
      { runId: "a", tool: "log_expense", allowance: "approved", result: { ok: true } },
    ]);
    expect(counts.get("a")).toEqual({ written: 1, connected: 2, granted: 1, failed: 0 });
  });
});

const task = (name: string, enabled: boolean, nextRunAt: string | null) =>
  ({ name, description: `${name} brief`, enabled, nextRunAt }) as TaskView;

describe("comingUpOf", () => {
  it("lists enabled tasks soonest first and counts the ones off", () => {
    expect(
      comingUpOf([
        task("late", true, "2026-12-01T09:00:00.000Z"),
        task("off", false, null),
        task("soon", true, "2026-11-30T08:00:00.000Z"),
      ]),
    ).toEqual({
      comingUp: [
        { name: "soon", description: "soon brief", nextRunAt: "2026-11-30T08:00:00.000Z" },
        { name: "late", description: "late brief", nextRunAt: "2026-12-01T09:00:00.000Z" },
      ],
      tasksOff: 1,
    });
  });
});

describe("toHomeRun", () => {
  it("carries what started the run, so Home can label an email run", () => {
    const run: AppRun = {
      id: "r1",
      taskName: "email",
      sourceKind: "channel",
      sourceRef: "msg-1",
      slot: new Date("2026-11-30T08:00:00.000Z"),
      // The package types tasks only; a channel run stores "message".
      trigger: "message" as AppRun["trigger"],
      status: "paused",
      pauseReason: "approval",
      startedAt: new Date("2026-11-30T08:00:00.000Z"),
      attempts: 1,
    };
    const home = toHomeRun({ run, summary: null }, new Map());
    expect(home).toMatchObject({ source: "channel", trigger: "message", taskName: "email" });
  });
});

const call = (name: string, args: Record<string, unknown>) => ({ name, args });

describe("pendingAmountOf", () => {
  it("reads one call's own amount and currency", () => {
    expect(
      pendingAmountOf([call("log_expense", { amount: 12.5, currency: "eur", type: "expense" })]),
    ).toEqual({ value: 12.5, currency: "EUR" });
  });

  it("sums several calls of the same currency exactly", () => {
    expect(
      pendingAmountOf([
        call("log_expense", { amount: 0.1, currency: "USD", type: "expense" }),
        call("log_from_document", { amount: 0.2, currency: "USD" }),
      ]),
    ).toEqual({ value: 0.3, currency: "USD" });
  });

  it("shows nothing when the currency is missing, mixed or invalid", () => {
    expect(pendingAmountOf([call("log_expense", { amount: 5, type: "expense" })])).toBeNull();
    expect(
      pendingAmountOf([call("log_expense", { amount: 5, currency: "euro", type: "expense" })]),
    ).toBeNull();
    expect(
      pendingAmountOf([
        call("log_expense", { amount: 5, currency: "EUR", type: "expense" }),
        call("log_expense", { amount: 5, currency: "USD", type: "expense" }),
      ]),
    ).toBeNull();
  });

  it("shows nothing when any pending call isn't an expense write or has no usable amount", () => {
    expect(pendingAmountOf([])).toBeNull();
    expect(pendingAmountOf([call("create_category", { amount: 5, currency: "EUR" })])).toBeNull();
    expect(
      pendingAmountOf([
        call("log_expense", { amount: 5, currency: "EUR", type: "expense" }),
        call("set_config", { key: "currency" }),
      ]),
    ).toBeNull();
    expect(
      pendingAmountOf([call("log_expense", { amount: "5", currency: "EUR", type: "expense" })]),
    ).toBeNull();
    expect(pendingAmountOf([call("log_expense", { amount: -5, currency: "EUR" })])).toBeNull();
  });
});

describe("pendingAmountOf, income and sign", () => {
  it("never counts income, alone, mixed with an expense, or with no type", () => {
    const income = call("log_expense", { amount: 2000, currency: "EUR", type: "income" });
    const expense = call("log_expense", { amount: 50, currency: "EUR", type: "expense" });
    expect(pendingAmountOf([income])).toBeNull();
    expect(pendingAmountOf([expense, income])).toBeNull();
    expect(pendingAmountOf([call("log_expense", { amount: 50, currency: "EUR" })])).toBeNull();
  });

  it("sums the absolute amount, as the tool stores it", () => {
    expect(
      pendingAmountOf([call("log_expense", { amount: -5, currency: "EUR", type: "expense" })]),
    ).toEqual({ value: 5, currency: "EUR" });
  });

  it("takes a document's amount as an expense", () => {
    expect(pendingAmountOf([call("log_from_document", { amount: 9, currency: "EUR" })])).toEqual({
      value: 9,
      currency: "EUR",
    });
  });
});

describe("homeHeaderOf", () => {
  // 2026-12-04 23:30 UTC is already Saturday 12:30 in Auckland.
  const now = new Date("2026-12-04T23:30:00.000Z");

  it("reads the greeting and date in the owner's zone, not the server's", () => {
    expect(homeHeaderOf(now, "UTC", null)).toEqual({
      greeting: "Good evening",
      date: "Friday 4 December",
      nextRun: null,
    });
    expect(homeHeaderOf(now, "Pacific/Auckland", null)).toMatchObject({
      greeting: "Good afternoon",
      date: "Saturday 5 December",
    });
  });

  it("splits the day at 5, 12 and 18 o'clock", () => {
    const at = (h: number) =>
      homeHeaderOf(new Date(Date.UTC(2026, 11, 4, h)), "UTC", null).greeting;
    expect([at(4), at(5), at(11), at(12), at(17), at(18)]).toEqual([
      "Good evening",
      "Good morning",
      "Good morning",
      "Good afternoon",
      "Good afternoon",
      "Good evening",
    ]);
  });

  it("names the next run in the zone", () => {
    expect(homeHeaderOf(now, "Europe/Paris", "2026-12-05T08:00:00.000Z").nextRun).toBe("Sat 09:00");
  });
});
