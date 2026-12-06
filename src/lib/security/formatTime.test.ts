import { describe, expect, it } from "vitest";
import { activeAgo, formatWhen } from "./formatTime";

describe("formatWhen", () => {
  it("writes the day and time in the given zone", () => {
    expect(formatWhen("2026-12-03T20:14:00.000Z", "Europe/Paris")).toBe("Thu 3 Dec 21:14");
    expect(formatWhen("2026-12-03T20:14:00.000Z", "UTC")).toBe("Thu 3 Dec 20:14");
  });
});

describe("activeAgo", () => {
  const now = "2026-12-03T20:00:00.000Z";
  it("says how long ago", () => {
    expect(activeAgo("2026-12-03T19:58:00.000Z", now)).toBe("active now");
    expect(activeAgo("2026-12-03T19:30:00.000Z", now)).toBe("active 30 min ago");
    expect(activeAgo("2026-12-03T18:00:00.000Z", now)).toBe("active 2 h ago");
    expect(activeAgo("2026-11-30T20:00:00.000Z", now)).toBe("active 3 d ago");
  });
});
