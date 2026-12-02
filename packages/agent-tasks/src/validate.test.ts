import { describe, expect, it } from "vitest";
import { MAX_BRIEF_LENGTH, validateTask, type TaskDraft } from "./validate";

const draft: TaskDraft = {
  name: "monthly-dining",
  description: "Report last month's dining.",
  schedule: "0 9 1 * *",
  timezone: "Europe/Paris",
  tools: ["run_sql", "run_sql"],
  brief: "  Report the total.  ",
};

describe("validateTask", () => {
  it("accepts a valid draft, trimmed and with tools deduplicated", () => {
    expect(validateTask(draft)).toEqual({
      ok: true,
      task: {
        name: "monthly-dining",
        description: "Report last month's dining.",
        schedule: "0 9 1 * *",
        timezone: "Europe/Paris",
        tools: ["run_sql"],
        brief: "Report the total.",
      },
    });
  });

  it("reports every problem at once, each on its field", () => {
    const result = validateTask({
      name: "Monthly Dining",
      description: "",
      schedule: "every month",
      tools: "run_sql",
      brief: "",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems.map((p) => p.field)).toEqual([
      "name",
      "description",
      "schedule",
      "tools",
      "brief",
    ]);
  });

  it("refuses a brief over the cap", () => {
    const result = validateTask({ ...draft, brief: "x".repeat(MAX_BRIEF_LENGTH + 1) });
    expect(result).toMatchObject({ ok: false, problems: [{ field: "brief" }] });
  });

  it("refuses an unknown time zone through the schedule check", () => {
    const result = validateTask({ ...draft, timezone: "Europe/Atlantis" });
    expect(result).toMatchObject({ ok: false, problems: [{ field: "schedule" }] });
  });
});
