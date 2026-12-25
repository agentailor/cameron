import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Migration 0027 turns `task_run_write` into `write_record` without losing a row. */

const sql = readFileSync(
  new URL("../../../drizzle/0027_write_record.sql", import.meta.url),
  "utf8",
);

describe("migration 0027_write_record", () => {
  it("renames the table and keeps its rows: no drop, no truncate, no delete", () => {
    expect(sql).toContain('ALTER TABLE "task_run_write" RENAME TO "write_record"');
    expect(sql).not.toMatch(/DROP TABLE|TRUNCATE|DELETE FROM/i);
  });

  it("fills origin and thread from each row's run before the column is required", () => {
    const backfill = sql.indexOf('UPDATE "write_record" w SET');
    const required = sql.indexOf('"origin" SET NOT NULL');
    expect(backfill).toBeGreaterThan(-1);
    expect(required).toBeGreaterThan(backfill);
    expect(sql).toContain("WHEN r.\"source_kind\" = 'channel' THEN 'email' ELSE 'task'");
    expect(sql).toContain('"thread_id" = r."thread_id"');
  });

  it("makes the run optional, so a chat write can have none", () => {
    expect(sql).toContain('ALTER COLUMN "run_id" DROP NOT NULL');
  });

  it("is never granted to the analytics role", () => {
    expect(sql).not.toMatch(/GRANT/i);
  });
});

describe("migration 0030_write_once", () => {
  const once = readFileSync(
    new URL("../../../drizzle/0030_write_once.sql", import.meta.url),
    "utf8",
  );

  it("clears the call id of rows recorded twice before the index, and deletes nothing", () => {
    expect(once.indexOf('UPDATE "write_record"')).toBeGreaterThan(-1);
    expect(once.indexOf("CREATE UNIQUE INDEX")).toBeGreaterThan(once.indexOf("UPDATE"));
    expect(once).not.toMatch(/DELETE FROM|TRUNCATE|DROP/i);
  });
});
