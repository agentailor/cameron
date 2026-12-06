import { describe, expect, it } from "vitest";
import type { TaskView } from "@/types/task";
import {
  filterCounts,
  filterTasks,
  mayDoLine,
  metaLine,
  scheduleInWords,
  splitTasks,
  taskTitle,
} from "./taskList";

const task = (over: Partial<TaskView> = {}): TaskView => ({
  name: "t",
  description: "d",
  schedule: "0 9 1 * *",
  timezone: "UTC",
  enabled: false,
  nextRunAt: null,
  limits: { timeoutMinutes: null, maxRetries: null },
  grantedTools: [],
  suggestedGrants: [],
  emailSummary: false,
  origin: "own",
  runCount: 0,
  joined: false,
  needs: [],
  ...over,
});

describe("splitTasks", () => {
  it("keeps the owner's own and the joined shipped tasks in Your tasks", () => {
    const own = task({ name: "a" });
    const joined = task({ name: "b", origin: "built-in", joined: true });
    const rec = task({ name: "c", origin: "built-in" });
    expect(splitTasks([own, joined, rec])).toEqual({ yours: [own, joined], recommended: [rec] });
  });

  it("a joined task stays in Your tasks when switched off", () => {
    const off = task({ origin: "built-in", joined: true, enabled: false });
    expect(splitTasks([off]).yours).toEqual([off]);
  });
});

describe("filters", () => {
  const list = [task({ name: "a", enabled: true }), task({ name: "b" }), task({ name: "c" })];
  it("filters and counts", () => {
    expect(filterCounts(list)).toEqual({ all: 3, on: 1, off: 2 });
    expect(filterTasks(list, "on").map((t) => t.name)).toEqual(["a"]);
    expect(filterTasks(list, "off").map((t) => t.name)).toEqual(["b", "c"]);
    expect(filterTasks(list, "all")).toHaveLength(3);
  });
});

describe("taskTitle", () => {
  it("reads a name as a title", () => expect(taskTitle("weekly-digest")).toBe("Weekly digest"));
});

describe("scheduleInWords", () => {
  it.each([
    ["0 9 1 * *", "the 1st of the month at 09:00"],
    ["0 8 * * MON", "Mondays at 08:00"],
    ["30 19 * * 0", "Sundays at 19:30"],
    ["0 8 * * 1,5", "Mondays and Fridays at 08:00"],
    ["0 8 * * 1-5", "weekdays at 08:00"],
    ["0 7 * * *", "every day at 07:00"],
    ["0 8 22 * *", "the 22nd of the month at 08:00"],
    ["0 8 12 * *", "the 12th of the month at 08:00"],
    ["*/5 * * * *", "*/5 * * * *"],
    ["0 9 1 6 *", "0 9 1 6 *"],
    ["0 9 15 * MON", "0 9 15 * MON"],
  ])("%s", (cron, words) => expect(scheduleInWords(cron)).toBe(words));
});

describe("mayDoLine", () => {
  it("never writes without asking when nothing declared or granted pauses", () => {
    expect(mayDoLine({ suggestedGrants: [], grantedTools: [] })).toBe(
      "never writes without asking",
    );
    expect(mayDoLine({ suggestedGrants: ["run_sql"], grantedTools: [] })).toBe(
      "never writes without asking",
    );
  });
  it("asks before each write when none is granted", () => {
    expect(mayDoLine({ suggestedGrants: ["log_expense"], grantedTools: [] })).toBe(
      "asks before each write",
    );
  });
  it("says writes run without asking once all are granted", () => {
    expect(mayDoLine({ suggestedGrants: ["log_expense"], grantedTools: ["log_expense"] })).toBe(
      "writes without asking",
    );
  });
  it("asks before some when only part is granted", () => {
    expect(
      mayDoLine({
        suggestedGrants: ["log_expense", "create_category"],
        grantedTools: ["log_expense"],
      }),
    ).toBe("asks before some writes");
  });
  it("counts a connected server's tool as an action", () => {
    expect(mayDoLine({ suggestedGrants: ["mail_search"], grantedTools: [] })).toBe(
      "asks before each action",
    );
  });
});

describe("metaLine", () => {
  it("shows the next run when on, and only Run now when off", () => {
    expect(metaLine(task({ enabled: true }), "Mon 7 Dec")).toBe(
      "the 1st of the month at 09:00 · next Mon 7 Dec · never writes without asking",
    );
    expect(metaLine(task(), null)).toBe(
      "the 1st of the month at 09:00 · off, only Run now · never writes without asking",
    );
  });
});
