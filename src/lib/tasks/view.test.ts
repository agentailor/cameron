import { describe, expect, it } from "vitest";
import { makeTask } from "@agentailor/agent-tasks/testing";
import { runAnswerOf, runSummaryOf, toRunView, toTaskView } from "./view";

const NOW = new Date("2026-11-25T12:00:00Z");

describe("toTaskView", () => {
  it("joins the owner's tasks once a setting exists, and carries what it needs", () => {
    const setting = {
      taskName: "x",
      enabled: false,
      enabledAt: null,
      limits: {},
      emailSummary: false,
    };
    expect(toTaskView(makeTask(), undefined, "UTC", NOW)).toMatchObject({
      joined: false,
      needs: [],
    });
    expect(toTaskView(makeTask(), setting, "UTC", NOW, [], 0, ["gmail signed in"])).toMatchObject({
      joined: true,
      enabled: false,
      needs: ["gmail signed in"],
    });
  });

  it("is off, with no next run, when the owner never enabled it", () => {
    expect(toTaskView(makeTask(), undefined, "UTC", NOW)).toMatchObject({
      enabled: false,
      nextRunAt: null,
      timezone: "UTC",
    });
  });

  it("shows the next slot in the task's own zone when enabled", () => {
    const view = toTaskView(
      makeTask({ timezone: "Europe/Paris" }),
      {
        taskName: "weekly-digest",
        enabled: true,
        enabledAt: NOW,
        limits: { maxRetries: 3 },
        emailSummary: false,
      },
      "UTC",
      NOW,
    );
    expect(view).toMatchObject({
      enabled: true,
      timezone: "Europe/Paris",
      nextRunAt: "2026-11-30T07:00:00.000Z",
    });
  });
});

describe("toTaskView origin", () => {
  it("is built-in unless the task says it's the owner's, with its run count", () => {
    expect(toTaskView(makeTask(), undefined, "UTC", NOW)).toMatchObject({
      origin: "built-in",
      runCount: 0,
    });
    expect(
      toTaskView({ ...makeTask(), origin: "own" }, undefined, "UTC", NOW, [], 4),
    ).toMatchObject({ origin: "own", runCount: 4 });
  });
});

describe("toRunView", () => {
  it("exposes the run's ref as its thread, and absent fields as null", () => {
    const view = toRunView({
      id: "r1",
      taskName: "weekly-digest",
      slot: NOW,
      trigger: "manual",
      status: "paused",
      pauseReason: "approval",
      ref: "thread-1",
      startedAt: NOW,
      attempts: 1,
    });
    expect(view).toMatchObject({ threadId: "thread-1", error: null, finishedAt: null });
  });
});

describe("runSummaryOf", () => {
  const ai = (content: unknown, extra = {}) =>
    ({ type: "ai", data: { id: "a", content, ...extra } }) as never;
  const tool = { type: "tool", data: { id: "t", content: "{}" } } as never;
  const human = { type: "human", data: { id: "h", content: "Home" } } as never;

  it("is the last agent message with text, even one that also requests calls", () => {
    expect(
      runSummaryOf([
        ai("first"),
        tool,
        ai("Seven invoices are below for approval.", { tool_calls: [{ id: "c" }] }),
      ]),
    ).toBe("Seven invoices are below for approval.");
  });

  it("skips tool-only agent messages and reads text blocks", () => {
    expect(runSummaryOf([ai([{ type: "text", text: "Done." }]), ai(""), tool])).toBe("Done.");
  });

  it("is null when the agent wrote nothing", () => {
    expect(runSummaryOf([ai("  "), tool])).toBeNull();
  });

  it("does not repeat the previous turn's answer for a turn that is only a tool call", () => {
    const thread = [human, ai("Which category?"), human, ai("", { tool_calls: [{ id: "c" }] })];
    expect(runSummaryOf(thread)).toBeNull();
    expect(runSummaryOf([...thread, tool, ai("Logged.")])).toBe("Logged.");
  });

  describe("runAnswerOf", () => {
    const messages = [human, ai("First answer."), human, ai("Second answer.")];

    it("reads the latest run from the thread, and an earlier one from its saved summary", () => {
      expect(runAnswerOf({ isLatest: true, messages, saved: "x" })).toBe("Second answer.");
      expect(runAnswerOf({ isLatest: false, messages, saved: "First answer." })).toBe(
        "First answer.",
      );
    });

    it("has no answer for a turn with no text, whatever was saved", () => {
      expect(runAnswerOf({ isLatest: true, messages: [human, ai("")], saved: "old" })).toBeNull();
    });

    it("falls back to the saved summary when the thread can't be read", () => {
      expect(runAnswerOf({ isLatest: true, messages: [], saved: "Done." })).toBe("Done.");
    });
  });
});
