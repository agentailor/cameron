import { describe, expect, it } from "vitest";
import type { TaskRunView } from "@/types/task";
import { runNotice } from "./runNotice";

const run = (over: Partial<TaskRunView>): TaskRunView => ({
  id: "r1",
  taskName: "monthly-invoices",
  source: "task",
  slot: "2026-11-28T18:00:00.000Z",
  trigger: "manual",
  status: "running",
  attempts: 1,
  pauseReason: null,
  error: null,
  threadId: "t1",
  startedAt: "2026-11-28T18:00:00.000Z",
  finishedAt: null,
  ...over,
});

describe("runNotice", () => {
  it("says the run started while it is going, linking to its run page", () => {
    expect(runNotice(run({}))).toEqual({
      text: "Run started.",
      pending: true,
      link: { href: "/tasks/runs/r1", label: "Watch it" },
    });
    // The run page exists before the run has a thread.
    expect(runNotice(run({ threadId: null })).link?.href).toBe("/tasks/runs/r1");
  });

  it("names why a paused run waits and offers Review", () => {
    expect(runNotice(run({ status: "paused", pauseReason: "approval" }))).toMatchObject({
      text: "Run paused: an action needs your approval.",
      pending: false,
      link: { label: "Review" },
    });
    expect(runNotice(run({ status: "paused", pauseReason: "server_request" })).text).toContain(
      "server",
    );
    expect(runNotice(run({ status: "paused", pauseReason: "question" })).text).toBe(
      "Run paused: Cameron has a question for you.",
    );
  });

  it("reports the end, with the error when it failed", () => {
    expect(runNotice(run({ status: "done" })).text).toBe("Run finished.");
    expect(runNotice(run({ status: "failed", error: "Ran out of steps (limit 50)." })).text).toBe(
      "Run failed: Ran out of steps (limit 50).",
    );
  });
});
