import { describe, expect, it } from "vitest";
import { currentDatePrefix, stripCurrentDate, withCurrentDate } from "./messageContext";

const at = new Date("2026-11-30T23:30:00Z");

describe("currentDatePrefix", () => {
  it("names today in the owner's zone", () => {
    expect(currentDatePrefix({ at, timezone: "Europe/Paris", isSet: true })).toBe(
      "[Current date: 2026-12-01 (Tuesday), Europe/Paris]",
    );
  });

  it("says when the server's zone stands in for the owner's", () => {
    expect(currentDatePrefix({ at, timezone: "UTC", isSet: false })).toBe(
      "[Current date: 2026-11-30 (Monday), the server's time zone UTC; the owner hasn't set theirs]",
    );
  });
});

describe("withCurrentDate / stripCurrentDate", () => {
  it("round-trips the owner's text exactly", () => {
    const text = "How much did I spend\non dining?";
    const sent = withCurrentDate(text, { at, timezone: "Europe/Paris", isSet: true });
    expect(sent.startsWith("[Current date: 2026-12-01")).toBe(true);
    expect(stripCurrentDate(sent)).toBe(text);
  });

  it("leaves text without the prefix alone, even one that mentions it later", () => {
    expect(stripCurrentDate("Hello")).toBe("Hello");
    expect(stripCurrentDate("I typed [Current date: x]\n\nmyself")).toBe(
      "I typed [Current date: x]\n\nmyself",
    );
  });
});
