import { describe, expect, it } from "vitest";
import { dayLabel, groupByDay, timeLabel } from "./days";

const NOW = new Date("2026-12-04T12:00:00Z");

describe("days", () => {
  it("labels today, yesterday and older days in the owner's zone", () => {
    expect(dayLabel(new Date("2026-12-04T09:00:00Z"), NOW, "UTC")).toBe("Today · Fri 4 Dec");
    expect(dayLabel(new Date("2026-12-03T09:00:00Z"), NOW, "UTC")).toBe("Yesterday · Thu 3 Dec");
    expect(dayLabel(new Date("2026-12-01T09:00:00Z"), NOW, "UTC")).toBe("Tue 1 Dec");
    expect(dayLabel(new Date("2025-12-01T09:00:00Z"), NOW, "UTC")).toBe("Mon 1 Dec 2025");
  });

  it("reads the day in the zone, not the browser's", () => {
    // 23:30 UTC on the 3rd is already the 4th in Paris.
    const at = new Date("2026-12-03T23:30:00Z");
    expect(dayLabel(at, NOW, "UTC")).toBe("Yesterday · Thu 3 Dec");
    expect(dayLabel(at, NOW, "Europe/Paris")).toBe("Today · Fri 4 Dec");
    expect(timeLabel(at, "Europe/Paris")).toBe("00:30");
  });

  it("groups consecutive items by day", () => {
    const items = [
      { at: "2026-12-04T10:00:00Z", id: "a" },
      { at: "2026-12-04T08:00:00Z", id: "b" },
      { at: "2026-12-03T22:00:00Z", id: "c" },
    ];
    const groups = groupByDay(items, NOW, "UTC");
    expect(groups.map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([
      ["Today · Fri 4 Dec", ["a", "b"]],
      ["Yesterday · Thu 3 Dec", ["c"]],
    ]);
  });

  it("yesterday is by calendar, across a month start", () => {
    expect(
      dayLabel(new Date("2026-11-30T09:00:00Z"), new Date("2026-12-01T12:00:00Z"), "UTC"),
    ).toBe("Yesterday · Mon 30 Nov");
  });
});
