import { describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { columnToDate } from "@/lib/database/timestamps";
import type { TransactionFilters } from "./transactionTypes";

vi.mock("@/lib/database/db", () => ({ default: {}, db: {} }));

const { listWhere } = await import("./transactionRepository");

const COMPARE: Record<string, (a: number, b: number) => boolean> = {
  ">=": (a, b) => a >= b,
  "<=": (a, b) => a <= b,
  "<": (a, b) => a < b,
};

/** Whether a row at `occurredAt` passes the date bounds of the generated SQL. */
function matches(filters: TransactionFilters, occurredAt: string): boolean {
  const { sql, params } = new PgDialect().sqlToQuery(listWhere(filters)!);
  const bounds = [...sql.matchAll(/"occurred_at" (>=|<=|<) \$(\d+)/g)];
  expect(bounds).toHaveLength(params.length);
  const at = columnToDate(occurredAt).getTime();
  return bounds.every(([, op, n]) =>
    COMPARE[op](at, new Date(utc(String(params[Number(n) - 1]))).getTime()),
  );
}

/** Postgres reads a zoneless bound against the naive UTC column as UTC. */
function utc(bound: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(bound)) return bound;
  return bound.endsWith("Z") ? bound : `${bound.replace(" ", "T")}Z`;
}

describe("listWhere date range", () => {
  it("has no condition without filters", () => {
    expect(listWhere({})).toBeUndefined();
  });

  // `<= '2026-10-30'` meant midnight, so the agent was told the day had no transactions.
  it("covers the whole end day when `to` is a date", () => {
    const filters = { to: "2026-10-30" };
    expect(matches(filters, "2026-10-30 00:00:00")).toBe(true);
    expect(matches(filters, "2026-10-30 12:00:00")).toBe(true);
    expect(matches(filters, "2026-10-30 23:59:59.999")).toBe(true);
    expect(matches(filters, "2026-10-31 00:00:00")).toBe(false);
  });

  it("keeps the exact moment when `to` carries a time", () => {
    for (const to of ["2026-10-30T12:00:00Z", new Date("2026-10-30T12:00:00Z")]) {
      expect(matches({ to }, "2026-10-30 12:00:00")).toBe(true);
      expect(matches({ to }, "2026-10-30 12:00:00.001")).toBe(false);
    }
  });

  it("returns exactly one day when `from` equals `to`", () => {
    const filters = { from: "2026-10-30", to: "2026-10-30" };
    expect(matches(filters, "2026-10-29 23:59:59.999")).toBe(false);
    expect(matches(filters, "2026-10-30 00:00:00")).toBe(true);
    expect(matches(filters, "2026-10-30 18:45:00")).toBe(true);
    expect(matches(filters, "2026-10-31 00:00:00")).toBe(false);
  });

  // Postgres refuses the value, which the agent can correct; rolling it over would hide it.
  it("passes a day that doesn't exist through unchanged", () => {
    const { params } = new PgDialect().sqlToQuery(listWhere({ to: "2026-02-31" })!);
    expect(params).toEqual(["2026-02-31"]);
  });
});
