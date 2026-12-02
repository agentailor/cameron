import { describe, expect, it } from "vitest";
import { calendarDay, zoneLabel } from "./calendarDay";

describe("calendarDay", () => {
  it("names the day in the given zone, not UTC", () => {
    // 23:30 UTC on 30 Nov is already 1 Dec in Paris.
    const at = new Date("2026-11-30T23:30:00Z");
    expect(calendarDay(at, "Europe/Paris")).toEqual({
      iso: "2026-12-01",
      weekday: "Tuesday",
      long: "Tuesday 1 December 2026",
    });
    expect(calendarDay(at, "UTC").iso).toBe("2026-11-30");
  });
});

describe("zoneLabel", () => {
  it("names the owner's zone, or says the server's is used", () => {
    expect(zoneLabel({ timezone: "Europe/Paris", isSet: true })).toBe("Europe/Paris");
    expect(zoneLabel({ timezone: "UTC", isSet: false })).toBe(
      "the server's time zone; the owner hasn't set theirs",
    );
  });
});
