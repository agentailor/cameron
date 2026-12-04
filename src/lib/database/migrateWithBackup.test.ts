import { describe, expect, it } from "vitest";
import journal from "../../../drizzle/meta/_journal.json";
import { backupFileName, pendingMigrations } from "./migrateWithBackup.mjs";

const JOURNAL = {
  entries: [
    { tag: "0000_a", when: 100 },
    { tag: "0001_b", when: 200 },
    { tag: "0002_c", when: 300 },
  ],
};

describe("pendingMigrations", () => {
  it("is everything on a database never migrated", () => {
    expect(pendingMigrations(JOURNAL, null)).toEqual(["0000_a", "0001_b", "0002_c"]);
  });

  it("is what comes after the last applied migration, as drizzle decides", () => {
    expect(pendingMigrations(JOURNAL, 200)).toEqual(["0002_c"]);
  });

  it("is nothing when the last one is applied, so no backup is taken", () => {
    expect(pendingMigrations(JOURNAL, 300)).toEqual([]);
  });

  it("reads the real journal", () => {
    const last = journal.entries.at(-1)!;
    expect(pendingMigrations(journal, last.when)).toEqual([]);
    expect(pendingMigrations(journal, null)).toHaveLength(journal.entries.length);
  });
});

describe("backupFileName", () => {
  it("is a timestamped name with no characters a filesystem refuses", () => {
    expect(backupFileName(new Date("2026-12-04T09:05:07.123Z"))).toBe(
      "cameron-premigrate-2026-12-04T09-05-07-123Z.sql",
    );
  });
});
