import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RETRY_MAX_MS, recoverInterruptedRuns } from "./recoverRuns";

const startup = new Date("2026-12-12T10:00:00Z");

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("recoverInterruptedRuns", () => {
  it("runs once when the database answers", async () => {
    const fail = vi.fn().mockResolvedValue(2);
    const wait = vi.fn();
    await recoverInterruptedRuns(fail, startup, wait);
    expect(fail).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });

  it("keeps trying until it succeeds, always with the startup time", async () => {
    const fail = vi.fn().mockResolvedValue(1);
    for (let i = 0; i < 6; i++) fail.mockRejectedValueOnce(new Error("timeout expired"));
    const waits: number[] = [];
    await recoverInterruptedRuns(fail, startup, async (ms) => void waits.push(ms));

    expect(fail).toHaveBeenCalledTimes(7);
    // A later time would fail runs that started after the restart.
    expect(fail.mock.calls.every(([before]) => before === startup)).toBe(true);
    expect(waits).toEqual([5_000, 10_000, 20_000, 40_000, RETRY_MAX_MS, RETRY_MAX_MS]);
    expect(console.error).toHaveBeenCalledTimes(1);
  });
});
