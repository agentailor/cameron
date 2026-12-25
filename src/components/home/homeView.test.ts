import { describe, expect, it } from "vitest";
import type { HomeResponse } from "@/types/home";
import { needsYouTag, pauseLine, plainSummary, showsTasks, writesLine } from "./homeView";

const EMPTY: HomeResponse = {
  header: { greeting: "Good morning", date: "Friday 4 December", nextRun: null },
  timezone: "UTC",
  needsYou: [],
  recent: [],
  comingUp: [],
  tasksOff: 0,
};
const run = { id: "r" } as HomeResponse["needsYou"][number];

describe("needsYouTag", () => {
  it("tags an approval APPROVE and a server's question ANSWER", () => {
    expect(needsYouTag("approval")).toBe("APPROVE");
    expect(needsYouTag("server_request")).toBe("ANSWER");
  });

  it("tags Cameron's own question ANSWER, and says whose it is", () => {
    expect(needsYouTag("question")).toBe("ANSWER");
    expect(pauseLine("question")).toBe("Cameron has a question for you");
  });

  it("never claims an approval for a pause it doesn't recognise", () => {
    expect(needsYouTag("interrupt")).toBe("REVIEW");
    expect(needsYouTag(null)).toBe("REVIEW");
    expect(pauseLine("interrupt")).toBe("waiting for you");
  });
});

describe("writesLine", () => {
  it("never calls a connected tool's call a write", () => {
    expect(writesLine({ written: 0, connected: 3, granted: 0, failed: 0 })).toBe(
      "wrote nothing · 3 connected tool calls",
    );
    expect(writesLine({ written: 2, connected: 1, granted: 1, failed: 0 })).toBe(
      "2 written · 1 connected tool call · 1 without asking",
    );
  });

  it("says a run wrote nothing", () => {
    expect(writesLine({ written: 0, connected: 0, granted: 0, failed: 0 })).toBe("wrote nothing");
  });

  it("counts what ran without asking", () => {
    expect(writesLine({ written: 3, connected: 0, granted: 2, failed: 0 })).toBe(
      "3 written · 2 without asking",
    );
    expect(writesLine({ written: 1, connected: 0, granted: 0, failed: 0 })).toBe("1 written");
  });

  it("never hides a failed write", () => {
    expect(writesLine({ written: 0, connected: 0, granted: 0, failed: 2 })).toBe(
      "wrote nothing · 2 failed",
    );
    expect(writesLine({ written: 1, connected: 0, granted: 1, failed: 1 })).toBe(
      "1 written · 1 without asking · 1 failed",
    );
  });
});

describe("showsTasks", () => {
  it("falls back to the chat hero with nothing to show, or before it loads", () => {
    expect(showsTasks(undefined)).toBe(false);
    expect(showsTasks(EMPTY)).toBe(false);
    // Tasks that exist but are all off are not enough.
    expect(showsTasks({ ...EMPTY, tasksOff: 3 })).toBe(false);
  });

  it("leads with tasks once a run waits, any run exists, or a task is on", () => {
    expect(showsTasks({ ...EMPTY, needsYou: [run] })).toBe(true);
    expect(showsTasks({ ...EMPTY, recent: [run] })).toBe(true);
    expect(
      showsTasks({
        ...EMPTY,
        comingUp: [{ name: "t", description: "", nextRunAt: "2026-12-01T08:00:00.000Z" }],
      }),
    ).toBe(true);
  });
});

describe("plainSummary", () => {
  it("strips markdown to one line", () => {
    expect(plainSummary("## Week\n\n- **€412.30** spent\n- see [it](http://x)")).toBe(
      "Week €412.30 spent see it",
    );
  });

  it("caps long reports", () => {
    const out = plainSummary("word ".repeat(100), 20);
    expect(out.length).toBeLessThanOrEqual(20);
    expect(out.endsWith("…")).toBe(true);
  });
});
