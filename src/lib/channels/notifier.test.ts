import { describe, expect, it, vi } from "vitest";
import type { Channel } from "@agentailor/agent-channels";
import type { TaskRun } from "@agentailor/agent-tasks";
import type { NotifiableRun } from "@/lib/repositories/taskRepository";
import type { ChannelSetting } from "@/types/channels";

// Every test passes its own deps; these only keep the real repositories (and Postgres) out.
vi.mock("@/lib/repositories/channelNotificationRepository", () => ({
  listRetryable: vi.fn(),
  claim: vi.fn(),
  markSent: vi.fn(),
  markFailed: vi.fn(),
}));
vi.mock("@/lib/repositories/channelSettingRepository", () => ({
  get: vi.fn(),
  advanceNotifiedThrough: vi.fn(),
}));
vi.mock("@/lib/repositories/taskRepository", () => ({
  listNotifiable: vi.fn(),
  getRun: vi.fn(),
  findRunByThread: vi.fn(),
}));
const fetchThreadHistory = vi.hoisted(() => vi.fn());
vi.mock("@/services/agentService", () => ({ fetchThreadHistory }));
vi.mock("@/lib/repositories/channelMessageRepository", () => ({ getProviderThread: vi.fn() }));
vi.mock("@/lib/repositories/writeRecordRepository", () => ({ outlinesForRuns: vi.fn() }));

import {
  CANDIDATE_LIMIT,
  MAX_SEND_ATTEMPTS,
  OVERLAP_MS,
  defaultDeps,
  notifyOnce,
  sendTestEmail,
  type NotifierDeps,
} from "./notifier";

const ENABLED_AT = new Date("2026-11-30T07:00:00Z");
import { QUIET_AFTER_OWNER_MS } from "./notifications";
import * as taskRepo from "@/lib/repositories/taskRepository";
const NOW = new Date("2026-11-30T10:00:00Z");

function setting(overrides: Partial<ChannelSetting> = {}): ChannelSetting {
  return {
    channel: "email",
    enabled: true,
    enabledAt: ENABLED_AT,
    ownerAddresses: ["owner@example.com"],
    channelAddress: "cameron@example.com",
    notifyNeedsYou: true,
    notifyFailed: true,
    includeFigures: false,
    redactLinks: true,
    redactEmails: true,
    notifiedThrough: ENABLED_AT,
    ...overrides,
  };
}

function notifiable(id: string, status: TaskRun["status"], at: string, extra = {}): NotifiableRun {
  return {
    run: {
      id,
      taskName: "weekly-digest",
      slot: new Date(at),
      trigger: "schedule",
      status,
      startedAt: new Date(at),
      attempts: 1,
      sourceKind: "task",
      sourceRef: null,
      ...extra,
    },
    summary: null,
    emailSummary: true,
    settledAt: new Date(at),
  };
}

interface Row {
  status: "pending" | "sent" | "failed";
  attempts: number;
  kind: string;
  runId: string | null;
  subject: string;
  body: string;
}

/** A settled email run: a channel run on its own thread. */
function emailRun(id: string, status: TaskRun["status"], at: string, extra = {}): NotifiableRun {
  const r = notifiable(id, status, at, {
    taskName: "email",
    trigger: "message",
    sourceKind: "channel",
    sourceRef: `msg-${id}`,
    ref: `thread-${id}`,
    ...extra,
  });
  return { ...r, emailSummary: false };
}

/** An in-memory notification log, run table and watermark, and a recording channel. */
function setup(runs: NotifiableRun[], overrides: Partial<NotifierDeps> = {}) {
  const log = new Map<string, Row>();
  let current = setting();
  const sent: { subject: string; text: string; idempotencyKey?: string }[] = [];
  const send = vi.fn<Channel["send"]>(async (message) => {
    sent.push(message);
    return { id: `re-${sent.length}` };
  });
  const replies: {
    target: { id: string; threadId: string };
    text: string;
    html?: string;
    key?: string;
  }[] = [];
  const reply = vi.fn<Channel["reply"]>(async (target, message) => {
    replies.push({ target, text: message.text, html: message.html, key: message.idempotencyKey });
    return { id: `reply-${replies.length}` };
  });
  const channel = { name: "email", capabilities: {} as never, send, reply } as Channel;
  const deps: NotifierDeps = {
    readSettings: async () => current,
    listNotifiable: vi.fn(async ({ after, limit }) =>
      runs
        .filter((r) => r.settledAt > after)
        .sort((a, b) => a.settledAt.getTime() - b.settledAt.getTime())
        .slice(0, limit),
    ),
    listRetryable: async (_c, max) =>
      [...log.entries()]
        .filter(([, r]) => r.status !== "sent" && r.attempts < max)
        .map(([key, r]) => ({
          key,
          kind: r.kind as "reply",
          runId: r.runId,
          subject: r.subject,
          body: r.body,
        })),
    claim: async ({ key, kind, runId, subject, body }) => {
      if (log.has(key)) return false;
      log.set(key, { status: "pending", attempts: 0, kind, runId, subject, body });
      return true;
    },
    markSent: async (_c, key) => {
      const row = log.get(key)!;
      log.set(key, { ...row, status: "sent", attempts: row.attempts + 1 });
    },
    markFailed: async (_c, key) => {
      const row = log.get(key)!;
      log.set(key, { ...row, status: "failed", attempts: row.attempts + 1 });
    },
    advanceNotifiedThrough: vi.fn(async (_c, to: Date) => {
      if (!current.notifiedThrough || to > current.notifiedThrough) {
        current = { ...current, notifiedThrough: to };
      }
    }),
    channelFor: () => channel,
    appUrl: () => "https://cameron.example.com",
    now: () => NOW,
    replyContextFor: async (run) => ({ answer: `The full answer on ${run.ref}.`, pending: [] }),
    writesFor: async () => ({ written: 1, connected: 0, granted: 1, failed: 0 }),
    replyTargetFor: async (runId) => ({ id: `msg-${runId}`, threadId: `provider-${runId}` }),
    ...overrides,
  };
  const configure = (patch: Partial<ChannelSetting>) => (current = { ...current, ...patch });
  return { deps, log, sent, send, replies, reply, configure, settings: () => current };
}

describe("notifyOnce", () => {
  it("sends each alert once, however many ticks see the run", async () => {
    const { deps, sent } = setup([notifiable("r1", "paused", "2026-11-30T08:00:00Z")]);

    expect(await notifyOnce(deps)).toEqual({
      sent: ["run:r1:paused:2026-11-30T08:00:00.000Z"],
      failed: [],
    });
    await notifyOnce(deps);

    expect(sent).toHaveLength(1);
    expect(sent[0].idempotencyKey).toBe("run:r1:paused:2026-11-30T08:00:00.000Z");
  });

  it("alerts a run that started before email was on but paused after", async () => {
    // Started 06:58, paused 07:03; email on at 07:00. Dated by the pause, not the start.
    const r = notifiable("r1", "paused", "2026-11-30T07:03:00Z", {
      startedAt: new Date("2026-11-30T06:58:00Z"),
    });
    const { deps, sent } = setup([r]);

    await notifyOnce(deps);

    expect(sent).toHaveLength(1);
  });

  it("sends in the order things happened", async () => {
    const { deps, sent } = setup([
      notifiable("new", "failed", "2026-11-30T09:00:00Z"),
      notifiable("old", "failed", "2026-11-30T08:00:00Z"),
    ]);

    await notifyOnce(deps);

    expect(sent.map((m) => m.idempotencyKey)).toEqual(["run:old:failed", "run:new:failed"]);
  });

  it("reads from just behind its watermark, then moves the watermark to the tick's start", async () => {
    const { deps, configure, settings } = setup([]);
    configure({ notifiedThrough: new Date("2026-11-30T09:00:00Z") });

    await notifyOnce(deps);

    expect(deps.listNotifiable).toHaveBeenCalledWith({
      after: new Date(new Date("2026-11-30T09:00:00Z").getTime() - OVERLAP_MS),
      limit: CANDIDATE_LIMIT,
    });
    expect(settings().notifiedThrough).toEqual(NOW);
  });

  it("never reads before email was turned on, whatever the overlap", async () => {
    const { deps } = setup([]);
    await notifyOnce(deps);
    expect(deps.listNotifiable).toHaveBeenCalledWith({ after: ENABLED_AT, limit: CANDIDATE_LIMIT });
  });

  it("switching a toggle on doesn't email runs from before", async () => {
    const earlier = notifiable("r1", "failed", "2026-11-30T08:00:00Z");
    const { deps, sent, configure } = setup([earlier]);
    configure({ notifyFailed: false });
    await notifyOnce(deps); // nothing to send; the watermark moves to 10:00

    configure({ notifyFailed: true });
    await notifyOnce(deps);

    expect(sent).toHaveLength(0);
  });

  it("with a full page, leaves the rest for the next tick", async () => {
    const many = Array.from({ length: CANDIDATE_LIMIT + 5 }, (_, i) =>
      notifiable(`r${i}`, "failed", new Date(Date.UTC(2026, 10, 30, 8, i)).toISOString()),
    );
    const { deps, sent, settings } = setup(many);

    await notifyOnce(deps);
    expect(sent).toHaveLength(CANDIDATE_LIMIT);
    expect(settings().notifiedThrough).toEqual(many[CANDIDATE_LIMIT - 1].settledAt);

    await notifyOnce(deps);
    expect(sent).toHaveLength(CANDIDATE_LIMIT + 5);
  });

  it("retries a failed send with the content first claimed, even after a setting changed", async () => {
    const failed = {
      ...notifiable("r1", "failed", "2026-11-30T08:00:00Z", { error: "Card 4242 declined" }),
    };
    const { deps, send, sent, configure } = setup([failed]);
    send.mockRejectedValueOnce(new Error("rate limited"));

    await notifyOnce(deps); // claimed without figures, send fails
    configure({ includeFigures: true });
    await notifyOnce(deps); // retried

    const [first, retry] = send.mock.calls.map(([message]) => message);
    expect(retry).toEqual(first); // same subject, body and key
    expect(retry.text).not.toContain("4242");
    expect(sent).toHaveLength(1);
  });

  it("gives up after the attempt cap", async () => {
    const { deps, send, log } = setup([notifiable("r1", "failed", "2026-11-30T08:00:00Z")]);
    send.mockRejectedValue(new Error("rate limited"));

    for (let i = 0; i < MAX_SEND_ATTEMPTS + 2; i++) await notifyOnce(deps);

    expect(send).toHaveBeenCalledTimes(MAX_SEND_ATTEMPTS);
    expect(log.get("run:r1:failed")).toMatchObject({ status: "failed", attempts: 5 });
  });

  it("sends nothing while email is off or not set up", async () => {
    const off = setup([notifiable("r1", "failed", "2026-11-30T08:00:00Z")], {
      readSettings: async () => setting({ enabled: false }),
    });
    expect(await notifyOnce(off.deps)).toEqual({ skipped: "off" });

    const noKey = setup([], { channelFor: () => null });
    expect(await notifyOnce(noKey.deps)).toEqual({ skipped: "not_configured" });
  });

  it("without an app URL, skips alerts (links would go nowhere) but still replies", async () => {
    const { deps, send, replies } = setup(
      [
        notifiable("r1", "failed", "2026-11-30T08:00:00Z"),
        emailRun("e1", "done", "2026-11-30T08:01:00Z"),
      ],
      {
        appUrl: () => {
          throw new Error("CAMERON_APP_URL is required");
        },
      },
    );
    const result = await notifyOnce(deps);
    expect(result).toMatchObject({ alertsSkipped: true, failed: [] });
    expect(send).not.toHaveBeenCalled();
    expect(replies).toHaveLength(1);
    expect(replies[0].text).toContain("Open Cameron to see the run.");
  });

  it("replies to an email run in its own thread with the full answer, even with figures off", async () => {
    const { deps, send, replies } = setup([emailRun("e1", "done", "2026-11-30T08:00:00Z")]);
    await notifyOnce(deps);
    await notifyOnce(deps);

    expect(send).not.toHaveBeenCalled();
    expect(replies).toHaveLength(1);
    expect(replies[0].target).toEqual({ id: "msg-e1", threadId: "provider-e1" });
    expect(replies[0].text).toContain("The full answer on thread-e1.");
    expect(replies[0].text).toContain("1 change written, 1 without asking");
    expect(replies[0].key).toBe("run:e1:reply:done:2026-11-30T08:00:00.000Z");
  });

  it("sends a reply's markdown as HTML too, rendered from the stored text", async () => {
    const { deps, replies } = setup([emailRun("e1", "done", "2026-11-30T08:00:00Z")], {
      replyContextFor: async () => ({ answer: "## Logged\n\n**$4.00** to GitHub", pending: [] }),
    });
    await notifyOnce(deps);
    expect(replies[0].text).toContain("## Logged");
    expect(replies[0].html).toContain("<h2>Logged</h2>");
    expect(replies[0].html).toContain("<strong>$4.00</strong>");
  });

  it("names what a paused email run waits on", async () => {
    const { deps, replies } = setup(
      [emailRun("e1", "paused", "2026-11-30T08:00:00Z", { pauseReason: "approval" })],
      {
        replyContextFor: async () => ({
          answer: "Logging it now.",
          pending: [{ name: "log_from_document", args: { amount: 4, account: "CREDIT" } }],
        }),
      },
    );
    await notifyOnce(deps);
    expect(replies[0].text).toContain("- `log_from_document` (amount: 4, account: CREDIT)");
  });

  describe("a follow-up turn that is only a tool call", () => {
    const human = (content: string) => ({ type: "human", data: { id: content, content } });
    const ai = (content: string, extra = {}) => ({
      type: "ai",
      data: { id: "a", content, ...extra },
    });
    const args = { amount: 31, merchant: "Lumen Shop" };
    const call = { id: "c1", name: "log_expense", args, type: "tool_call" };
    const before = [human("a receipt"), ai("Which category should I use?"), human("Home")];

    /** The real `replyContextFor`, over this history. */
    async function replyFor(status: TaskRun["status"], history: unknown[], extra = {}) {
      const run = emailRun("r1", status, "2026-11-30T09:59:00Z", extra);
      vi.mocked(taskRepo.findRunByThread).mockResolvedValue(run.run as never);
      fetchThreadHistory.mockResolvedValue(history);
      const { deps, replies } = setup([run], { replyContextFor: defaultDeps.replyContextFor });
      await notifyOnce(deps);
      return replies[0].text;
    }

    it("starts at what it waits on, not at the previous turn's answer", async () => {
      const paused = ai("", { tool_calls: [call], pendingToolCallIds: ["c1"] });
      const text = await replyFor("paused", [...before, paused], { pauseReason: "approval" });
      expect(text).not.toContain("Which category");
      expect(text).toMatch(/^Waiting for your approval/);
      expect(text).toContain("Lumen Shop");
    });

    it("says Done. when it finished without a word", async () => {
      const ran = { type: "tool", data: { id: "c1", tool_call_id: "c1", content: "{}" } };
      const text = await replyFor("done", [...before, ai("", { tool_calls: [call] }), ran]);
      expect(text).not.toContain("Which category");
      expect(text).toMatch(/^Done\./);
    });
  });

  it("keeps alerts plain text", async () => {
    const { deps, sent } = setup([notifiable("r1", "failed", "2026-11-30T08:00:00Z")]);
    await notifyOnce(deps);
    expect(sent).toHaveLength(1);
    expect((sent[0] as { html?: string }).html).toBeUndefined();
  });

  it("replies to an email run whatever the alert toggles say", async () => {
    const { deps, replies, configure } = setup([
      emailRun("e1", "paused", "2026-11-30T08:00:00Z", { pauseReason: "approval" }),
    ]);
    configure({ notifyNeedsYou: false, notifyFailed: false });
    await notifyOnce(deps);
    expect(replies).toHaveLength(1);
    expect(replies[0].text).toContain("Email can't approve anything");
  });

  it("sends a reply whose email is gone as a new email to the owner", async () => {
    const { deps, send, replies } = setup([emailRun("e1", "failed", "2026-11-30T08:00:00Z")], {
      replyTargetFor: async () => null,
    });
    await notifyOnce(deps);
    expect(replies).toHaveLength(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].subject).toBe("From Cameron");
  });

  it("retries a failed reply into the same thread", async () => {
    let fail = true;
    const { deps, replies, reply } = setup([emailRun("e1", "done", "2026-11-30T08:00:00Z")]);
    reply.mockImplementationOnce(async () => {
      if (fail) throw new Error("Resend is down");
      return { id: "x" };
    });
    expect(await notifyOnce(deps)).toMatchObject({
      failed: ["run:e1:reply:done:2026-11-30T08:00:00.000Z"],
    });
    fail = false;
    expect(await notifyOnce(deps)).toMatchObject({
      sent: ["run:e1:reply:done:2026-11-30T08:00:00.000Z"],
    });
    expect(replies.at(-1)?.target).toEqual({ id: "msg-e1", threadId: "provider-e1" });
  });

  describe("right after the owner acted on a run", () => {
    // Paused at 09:59, a minute after the owner resumed it in the app; NOW is 10:00.
    const acted = new Date("2026-11-30T09:58:00Z");
    const paused = () =>
      notifiable("r1", "paused", "2026-11-30T09:59:00Z", {
        startedAt: acted,
        ownerActedAt: acted,
      });

    it("holds the pause's email, and keeps the watermark at it", async () => {
      const { deps, sent, settings } = setup([paused()]);

      expect(await notifyOnce(deps)).toEqual({ sent: [], failed: [] });

      expect(sent).toHaveLength(0);
      expect(settings().notifiedThrough).toEqual(new Date("2026-11-30T09:59:00Z"));
    });

    it("emails it once the quiet time is over and the run is still at that pause", async () => {
      let now = NOW;
      const { deps, sent } = setup([paused()], { now: () => now });
      await notifyOnce(deps);

      now = new Date(acted.getTime() + QUIET_AFTER_OWNER_MS);
      await notifyOnce(deps);

      expect(sent.map((m) => m.idempotencyKey)).toEqual(["run:r1:paused:2026-11-30T09:58:00.000Z"]);
    });

    it("never emails a pause the owner moved past in the meantime", async () => {
      let now = NOW;
      const runs = [paused()];
      const { deps, sent } = setup(runs, { now: () => now });
      await notifyOnce(deps);

      // The owner answered it: the run is running again, so nothing about that pause is listed.
      runs.length = 0;
      now = new Date(acted.getTime() + QUIET_AFTER_OWNER_MS);
      await notifyOnce(deps);

      expect(sent).toHaveLength(0);
    });

    it("still emails a failure at once", async () => {
      const failed = notifiable("r1", "failed", "2026-11-30T09:59:00Z", { ownerActedAt: acted });
      const { deps, sent } = setup([failed]);

      await notifyOnce(deps);

      expect(sent).toHaveLength(1);
    });
  });

  it("doesn't email a finished run whose task didn't opt in", async () => {
    const quiet = { ...notifiable("r1", "done", "2026-11-30T08:00:00Z"), emailSummary: false };
    const { deps, send } = setup([quiet]);

    expect(await notifyOnce(deps)).toEqual({ sent: [], failed: [] });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("sendTestEmail", () => {
  it("sends whether email is on or off", async () => {
    const { deps, sent } = setup([], { readSettings: async () => setting({ enabled: false }) });

    expect(await sendTestEmail(deps)).toEqual({ ok: true, to: "owner@example.com" });
    expect(sent[0].subject).toBe("Test from Cameron");
  });

  it("needs both addresses and a key", async () => {
    const noAddress = setup([], { readSettings: async () => setting({ ownerAddresses: [] }) });
    expect(await sendTestEmail(noAddress.deps)).toMatchObject({ problem: "missing_address" });

    const noKey = setup([], { channelFor: () => null });
    expect(await sendTestEmail(noKey.deps)).toMatchObject({ problem: "not_configured" });
  });

  it("reports a failed send", async () => {
    const { deps, send } = setup([]);
    send.mockRejectedValue(new Error("Resend refused the API key."));

    expect(await sendTestEmail(deps)).toEqual({
      ok: false,
      problem: "send_failed",
      message: "Resend refused the API key.",
    });
  });
});
