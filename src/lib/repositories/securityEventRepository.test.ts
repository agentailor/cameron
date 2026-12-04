import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const values = vi.fn();
const limit = vi.fn();
vi.mock("@/lib/database/db", () => {
  const db = {
    insert: () => ({ values: (v: unknown) => ({ returning: () => values(v) }) }),
    select: () => ({
      from: () => ({ where: () => ({ orderBy: () => ({ limit: (n: number) => limit(n) }) }) }),
    }),
  };
  return { default: db, db };
});

const repo = await import("./securityEventRepository");

const row = (id: string, occurredAt: string) => ({
  id,
  occurredAt,
  kind: "sign_in",
  sessionId: "s-1",
  ip: null,
  userAgent: null,
  detail: {},
});

beforeEach(() => {
  values.mockReset().mockImplementation(async (v) => [v]);
  limit.mockReset();
});

describe("record", () => {
  it("inserts a checked event with an app-made id and a UTC column timestamp", async () => {
    const event = await repo.record({
      kind: "approval_decision",
      detail: { tool: "log_expense", decision: "deny", runId: "r-1" },
      sessionId: "s-1",
      userAgent: "A".repeat(600),
    });

    const inserted = values.mock.calls[0][0];
    expect(inserted.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(inserted.occurredAt).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}$/);
    expect(inserted.userAgent).toHaveLength(512);
    expect(event.occurredAt).toBeInstanceOf(Date);
    expect(event.detail).toEqual({ tool: "log_expense", decision: "deny", runId: "r-1" });
  });

  it("refuses an invalid event before touching the database", async () => {
    await expect(
      repo.record({ kind: "sign_out", detail: { email: "x@example.com" } } as never),
    ).rejects.toMatchObject({ name: "InvalidSecurityEventError", reason: "invalid_detail" });
    await expect(repo.record({ kind: "nope", detail: {} } as never)).rejects.toMatchObject({
      reason: "unknown_kind",
    });
    expect(values).not.toHaveBeenCalled();
  });
});

describe("list", () => {
  it("returns a cursor at the last row when the page is full, as ISO", async () => {
    limit.mockResolvedValue([
      row("b", "2026-12-04 10:00:00.000"),
      row("a", "2026-12-04 09:00:00.000"),
    ]);
    const page = await repo.list({ limit: 2 });
    expect(page.rows.map((r) => r.id)).toEqual(["b", "a"]);
    expect(page.nextCursor).toEqual({ occurredAt: "2026-12-04T09:00:00.000Z", id: "a" });
  });

  it("has no cursor on a short page", async () => {
    limit.mockResolvedValue([row("a", "2026-12-04 09:00:00.000")]);
    expect((await repo.list({ limit: 2 })).nextCursor).toBeNull();
  });

  it("clamps the limit", async () => {
    limit.mockResolvedValue([]);
    await repo.list({ limit: 10_000 });
    await repo.list({ limit: 0 });
    expect(limit.mock.calls).toEqual([[repo.MAX_LIST_LIMIT], [1]]);
  });
});

describe("listWhere", () => {
  const toSql = (where: ReturnType<typeof repo.listWhere>) => new PgDialect().sqlToQuery(where!);

  it("has no filter on the first page of every kind", () => {
    expect(repo.listWhere(null)).toBeUndefined();
  });

  it("pages strictly after the cursor and filters by kind", () => {
    const { sql, params } = toSql(
      repo.listWhere({ occurredAt: "2026-12-04 09:00:00.000", id: "a" }, ["sign_in", "sign_out"]),
    );
    expect(sql).toContain('"security_event"."kind" in');
    expect(sql).toContain('"security_event"."occurred_at" <');
    expect(params).toEqual([
      "sign_in",
      "sign_out",
      "2026-12-04 09:00:00.000",
      "2026-12-04 09:00:00.000",
      "a",
    ]);
  });
});

describe("insert-only", () => {
  it("exports no way to change or remove an event", () => {
    const functions = Object.entries(repo)
      .filter(([, v]) => typeof v === "function" && !/^[A-Z]/.test(v.name))
      .map(([k]) => k)
      .sort();
    expect(functions).toEqual(["list", "listWhere", "record"]);
  });

  // Reads the committed migrations: the database, not this file, is what refuses.
  const migrations = readdirSync(join(process.cwd(), "drizzle"))
    .filter((f) => f.endsWith(".sql"))
    .map((f) => readFileSync(join(process.cwd(), "drizzle", f), "utf8"))
    .join("\n");

  it("has triggers refusing UPDATE, DELETE and TRUNCATE", () => {
    expect(migrations).toMatch(/BEFORE UPDATE OR DELETE ON "security_event"\s+FOR EACH ROW/);
    expect(migrations).toMatch(/BEFORE TRUNCATE ON "security_event"\s+FOR EACH STATEMENT/);
    expect(migrations).not.toMatch(/DROP TRIGGER/i);
  });

  it("is never readable by cameron_analytics, the role run_sql runs as", () => {
    expect(migrations).not.toMatch(/GRANT [^;]*security_event[^;]*TO cameron_analytics/i);
    expect(migrations).not.toMatch(/ALTER DEFAULT PRIVILEGES[^;]*cameron_analytics/i);
    expect(migrations).not.toMatch(/GRANT [^;]*ON ALL TABLES[^;]*TO (cameron_analytics|PUBLIC)/i);
  });
});
