import { describe, expect, it } from "vitest";
import type { TaskView } from "@/types/task";
import { comingUpOf, countWrites } from "./home";

describe("countWrites", () => {
  it("counts successes, granted successes and failures per run", () => {
    const counts = countWrites([
      { runId: "a", source: "granted", result: { ok: true } },
      { runId: "a", source: "approved", result: {} },
      { runId: "a", source: "granted", result: { ok: false } },
      { runId: "a", source: "granted", result: { error: "tool_failed" } },
      { runId: "b", source: "granted", result: {} },
    ]);
    expect(counts.get("a")).toEqual({ written: 2, granted: 1, failed: 2 });
    expect(counts.get("b")).toEqual({ written: 1, granted: 1, failed: 0 });
    expect(counts.has("c")).toBe(false);
  });
});

const task = (name: string, enabled: boolean, nextRunAt: string | null) =>
  ({ name, description: `${name} brief`, enabled, nextRunAt }) as TaskView;

describe("comingUpOf", () => {
  it("lists enabled tasks soonest first and counts the ones off", () => {
    expect(
      comingUpOf([
        task("late", true, "2026-12-01T09:00:00.000Z"),
        task("off", false, null),
        task("soon", true, "2026-11-30T08:00:00.000Z"),
      ]),
    ).toEqual({
      comingUp: [
        { name: "soon", description: "soon brief", nextRunAt: "2026-11-30T08:00:00.000Z" },
        { name: "late", description: "late brief", nextRunAt: "2026-12-01T09:00:00.000Z" },
      ],
      tasksOff: 1,
    });
  });
});
