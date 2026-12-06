import { describe, expect, it } from "vitest";
import { boundFor, formatCursor, parseCursor } from "./cursor";

const cursor = { at: "2026-12-01T09:00:00.000Z", kind: "write" as const, id: "w-5" };

describe("cursor", () => {
  it("round-trips", () => {
    expect(parseCursor(formatCursor(cursor))).toEqual(cursor);
  });

  it.each([
    null,
    undefined,
    "",
    "x",
    "a~b",
    "2026-12-01T09:00:00.000Z~other~id",
    "nope~run~id",
    "2026-12-01T09:00:00.000Z~run~",
  ])("refuses %j", (value) => {
    expect(parseCursor(value)).toBeNull();
  });
});

describe("boundFor", () => {
  it("has none without a cursor", () => {
    expect(boundFor("run", null)).toBeNull();
  });

  it("compares (time, id) within the cursor's own kind", () => {
    expect(boundFor("write", cursor)).toEqual({ mode: "tuple", at: cursor.at, id: "w-5" });
  });

  // Order is (time, kind, id) descending, and "run" < "write": at the cursor's own time a run
  // comes after a write, so it is still to come; a write after a run cursor is not.
  it("keeps a run at the cursor's time when the cursor is a write", () => {
    expect(boundFor("run", cursor)).toEqual({ mode: "lte", at: cursor.at });
  });

  it("drops a write at the cursor's time when the cursor is a run", () => {
    expect(boundFor("write", { ...cursor, kind: "run" })).toEqual({ mode: "lt", at: cursor.at });
  });
});
