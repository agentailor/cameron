import { describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

vi.mock("@/lib/database/db", () => ({ default: {}, db: {} }));

const { listWhere } = await import("./threadRepository");

const toSql = (where: ReturnType<typeof listWhere>) => new PgDialect().sqlToQuery(where!);

describe("listWhere", () => {
  it("lists chat threads only: a task run's thread is shown as its run", () => {
    const { sql, params } = toSql(listWhere(null));
    expect(sql).toContain('"thread"."kind" = $1');
    expect(params).toEqual(["chat"]);
  });

  it("keeps the filter on later pages", () => {
    const { sql, params } = toSql(listWhere({ updatedAt: "2026-11-28 10:00:00.000", id: "t-9" }));
    expect(sql).toContain('"thread"."kind" = $1');
    expect(params[0]).toBe("chat");
    expect(params).toContain("t-9");
  });
});
