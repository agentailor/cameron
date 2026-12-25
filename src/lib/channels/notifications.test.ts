import { describe, expect, it } from "vitest";
import type { TaskRun } from "@agentailor/agent-tasks";
import {
  pendingCallsOf,
  planBusyReply,
  planUnverifiedNotice,
  planRunNotification,
  planRunReply,
  planTestNotification,
  runUrl,
} from "./notifications";

const APP = "https://cameron.example.com";
const settings = { notifyNeedsYou: true, notifyFailed: true, includeFigures: false };

function run(overrides: Partial<TaskRun> = {}): TaskRun {
  return {
    id: "run-1",
    taskName: "weekly-digest",
    slot: new Date("2026-11-30T08:00:00Z"),
    trigger: "schedule",
    status: "done",
    startedAt: new Date("2026-11-30T08:00:01Z"),
    attempts: 1,
    ...overrides,
  };
}

const plan = (r: TaskRun, extra: Partial<Parameters<typeof planRunNotification>[0]> = {}) =>
  planRunNotification({
    run: r,
    summary: "You spent $412.80 on dining.",
    emailSummary: true,
    settings,
    appUrl: APP,
    ...extra,
  });

describe("planRunNotification", () => {
  it("alerts a paused run, keyed by its attempt so each pause alerts once", () => {
    const p = plan(run({ status: "paused", pauseReason: "approval" }))!;

    expect(p.key).toBe("run:run-1:paused:2026-11-30T08:00:01.000Z");
    expect(p.kind).toBe("needs_you");
    expect(p.message.subject).toBe("weekly-digest is waiting for you");
    expect(p.message.text).toContain("It needs your approval to continue.");
    expect(p.message.text).toContain(`${APP}/tasks/runs/run-1`);
  });

  it("gives a resumed run that pauses again a new key", () => {
    const first = plan(run({ status: "paused" }))!.key;
    const again = plan(run({ status: "paused", startedAt: new Date("2026-11-30T09:00:00Z") }))!.key;
    expect(again).not.toBe(first);
  });

  it("names a server's question as what the run waits on", () => {
    expect(plan(run({ status: "paused", pauseReason: "server_request" }))!.message.text).toContain(
      "A connected server asked a question",
    );
  });

  it("names Cameron's question as what the run waits on", () => {
    expect(plan(run({ status: "paused", pauseReason: "question" }))!.message.text).toContain(
      "Cameron has a question for you.",
    );
  });

  it("keeps a failed run's error out unless figures are on", () => {
    const failed = run({ status: "failed", error: "Card ending 4242 declined" });

    expect(plan(failed)!.message.text).not.toContain("4242");
    expect(
      plan(failed, { settings: { ...settings, includeFigures: true } })!.message.text,
    ).toContain("Error: Card ending 4242 declined");
    expect(plan(failed)!.key).toBe("run:run-1:failed");
  });

  it("emails a finished run's summary only when its task opted in, figures only when on", () => {
    expect(plan(run(), { emailSummary: false })).toBeNull();

    const headline = plan(run())!;
    expect(headline.message.subject).toBe("weekly-digest finished");
    expect(headline.message.text).not.toContain("$412.80");
    expect(headline.message.text).toContain("Its summary is on the run page.");

    expect(
      plan(run(), { settings: { ...settings, includeFigures: true } })!.message.text,
    ).toContain("You spent $412.80 on dining.");
  });

  it("respects the owner's alert toggles", () => {
    const off = { ...settings, notifyNeedsYou: false, notifyFailed: false };
    expect(plan(run({ status: "paused" }), { settings: off })).toBeNull();
    expect(plan(run({ status: "failed" }), { settings: off })).toBeNull();
  });

  it("never emails about a running run", () => {
    expect(plan(run({ status: "running" }))).toBeNull();
  });

  it("says in every message that email never approves anything", () => {
    expect(plan(run({ status: "paused" }))!.message.text).toContain(
      "email never approves anything",
    );
  });
});

describe("planTestNotification", () => {
  it("has a fresh key each time, so every click sends", () => {
    const a = planTestNotification(new Date("2026-11-30T10:00:00Z"), APP);
    const b = planTestNotification(new Date("2026-11-30T10:00:01Z"), APP);
    expect(a.key).not.toBe(b.key);
    expect(a.runId).toBeNull();
  });
});

it("encodes the run id in the link", () => {
  expect(runUrl(APP, "a/b")).toBe(`${APP}/tasks/runs/a%2Fb`);
});

describe("planRunReply", () => {
  const none = { written: 0, connected: 0, granted: 0, failed: 0 };
  const reply = (
    r: TaskRun,
    answer: string | null = "You spent $412.80 on dining.",
    writes = none,
  ) => planRunReply({ run: r, answer, writes, appUrl: APP });

  it("carries the answer itself, with a link, keyed per settle", () => {
    const p = reply(run())!;
    expect(p.kind).toBe("reply");
    expect(p.message.subject).toBe("");
    expect(p.message.text).toContain("You spent $412.80 on dining.");
    expect(p.message.text).toContain(`${APP}/tasks/runs/run-1`);
    expect(p.key).toBe("run:run-1:reply:done:2026-11-30T08:00:01.000Z");
  });

  it("gives a resumed run that pauses again a new key", () => {
    const first = reply(run({ status: "paused", pauseReason: "approval" }))!;
    const again = reply(
      run({
        status: "paused",
        pauseReason: "approval",
        startedAt: new Date("2026-11-30T09:00:00Z"),
      }),
    )!;
    expect(first.key).not.toBe(again.key);
    expect(first.message.text).toContain("It needs your approval to continue.");
  });

  it("says what it wrote, and where a logged expense can be undone", () => {
    const p = reply(run(), "Logged it.", { written: 2, connected: 0, granted: 1, failed: 1 })!;
    expect(p.message.text).toContain("2 changes written, 1 without asking, 1 failed.");
    expect(p.message.text).toContain(
      "Every change is listed on the run page, where a logged expense can be undone.",
    );
    expect(p.message.text).not.toContain("a granted one");
  });

  it("counts connected tool calls apart, and never as changes", () => {
    const only = reply(run(), "Read.", { written: 0, connected: 3, granted: 0, failed: 0 })!;
    expect(only.message.text).toContain(
      "3 connected tool calls. Every call is listed on the run page.",
    );
    expect(only.message.text).not.toContain("change");
    const both = reply(run(), "Done.", { written: 1, connected: 1, granted: 1, failed: 0 })!;
    expect(both.message.text).toContain(
      "1 change written, 1 connected tool call, 1 without asking. Every change is listed",
    );
  });

  it("names each call a paused run waits on, with its plain arguments", () => {
    const p = planRunReply({
      run: run({ status: "paused", pauseReason: "approval" }),
      answer: "Logging it now.",
      pending: [
        {
          name: "log_from_document",
          args: {
            fileKey: "abc.pdf",
            amount: 4,
            currency: "USD",
            merchant: "GitHub, Inc.",
            description: "x".repeat(200),
            nested: { a: 1 },
          },
        },
        { name: "server_tool", args: {} },
      ],
      writes: { written: 0, connected: 0, granted: 0, failed: 0 },
      appUrl: APP,
    })!;
    const text = p.message.text;
    expect(text).toContain("Waiting for your approval:");
    expect(text).toContain(
      "- `log_from_document` (amount: 4, currency: USD, merchant: GitHub, Inc., description: ",
    );
    expect(text).not.toContain("fileKey");
    expect(text).not.toContain("nested");
    expect(text).not.toContain("x".repeat(100));
    expect(text).toContain("- `server_tool`\n");
  });

  it("names nothing pending for a finished run", () => {
    const p = planRunReply({
      run: run(),
      answer: "Done.",
      pending: [{ name: "log_expense", args: { amount: 1 } }],
      writes: { written: 0, connected: 0, granted: 0, failed: 0 },
      appUrl: APP,
    })!;
    expect(p.message.text).not.toContain("Waiting for your approval");
  });

  it("gives a failed run's error, and works without an app URL", () => {
    const p = planRunReply({
      run: run({ status: "failed", error: "Model unavailable." }),
      answer: null,
      writes: none,
      appUrl: null,
    })!;
    expect(p.message.text).toContain("This stopped before it finished. Model unavailable.");
    expect(p.message.text).toContain("Open Cameron to see the run.");
  });

  it("never replies for a running run", () => {
    expect(reply(run({ status: "running" }))).toBeNull();
  });
});

it("planBusyReply says the message wasn't read, once per message", () => {
  const p = planBusyReply({
    messageId: "m1",
    openRun: { id: "run-1", status: "paused" },
    appUrl: APP,
  });
  expect(p.key).toBe("message:m1:busy");
  expect(p.runId).toBe("run-1");
  expect(p.message.text).toContain("still waiting for you in the app, so this message wasn't read");
});

it("pendingCallsOf reads the calls the chat marks pending", () => {
  expect(
    pendingCallsOf([
      { type: "human", data: { id: "h", content: "hi" } },
      {
        type: "ai",
        data: {
          id: "a",
          content: "",
          tool_calls: [
            { id: "c1", name: "read_document", args: {} },
            { id: "c2", name: "log_from_document", args: { amount: 4 } },
          ],
          pendingToolCallIds: ["c2"],
        },
      },
    ] as never),
  ).toEqual([{ name: "log_from_document", args: { amount: 4 } }]);
});

describe("planUnverifiedNotice", () => {
  it("sends at most one a day, as a new email that names nothing from the message", () => {
    const morning = planUnverifiedNotice({ now: new Date("2026-11-30T08:00:00Z"), appUrl: APP });
    const evening = planUnverifiedNotice({ now: new Date("2026-11-30T21:00:00Z"), appUrl: APP });
    const next = planUnverifiedNotice({ now: new Date("2026-12-01T08:00:00Z"), appUrl: null });
    expect(morning.key).toBe("unverified:2026-11-30");
    expect(evening.key).toBe(morning.key);
    expect(next.key).toBe("unverified:2026-12-01");
    expect(morning).toMatchObject({ kind: "unverified", runId: null });
    expect(morning.message.subject).toBe("An email Cameron didn't read");
    expect(morning.message.text).toContain(`${APP}/settings/email`);
    expect(next.message.text).not.toContain("http");
  });
});
