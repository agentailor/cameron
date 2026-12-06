import { describe, expect, it } from "vitest";
import { grantsHref, runKindLabel, runTitle, slotLabel, triggerLabel } from "./runSource";

const task = { source: "task", trigger: "schedule" } as const;
const now = { source: "task", trigger: "manual" } as const;
const email = { source: "channel", trigger: "message" } as const;

describe("run origin labels", () => {
  it("names each kind of run", () => {
    expect([task, now, email].map(triggerLabel)).toEqual(["schedule", "Run now", "email"]);
    expect([task, now, email].map(runKindLabel)).toEqual([
      "scheduled run",
      "Run now",
      "email message",
    ]);
    expect([task, now, email].map(slotLabel)).toEqual(["Scheduled", "Asked", "Received"]);
  });

  it("sends an email run's grants to the email page", () => {
    expect(grantsHref(email)).toBe("/settings/email");
    expect(grantsHref(task)).toBe("/tasks");
  });

  it("names an email run after its channel, never as a task", () => {
    expect(runTitle({ ...email, taskName: "email" })).toBe("email message");
    expect(runTitle({ ...task, taskName: "weekly-review" })).toBe("weekly-review");
  });
});
