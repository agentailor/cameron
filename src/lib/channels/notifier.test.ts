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
vi.mock("@/lib/repositories/taskRepository", () => ({ listNotifiable: vi.fn() }));

import {
  CANDIDATE_LIMIT,
  MAX_SEND_ATTEMPTS,
  OVERLAP_MS,
  notifyOnce,
  sendTestEmail,
  type NotifierDeps,
} from "./notifier";

const ENABLED_AT = new Date("2026-11-30T07:00:00Z");
const NOW = new Date("2026-11-30T10:00:00Z");

function setting(overrides: Partial<ChannelSetting> = {}): ChannelSetting {
  return {
    channel: "email",
    enabled: true,
    enabledAt: ENABLED_AT,
    ownerAddress: "owner@example.com",
    channelAddress: "cameron@example.com",
    notifyNeedsYou: true,
    notifyFailed: true,
    includeFigures: false,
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
  subject: string;
  body: string;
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
  const channel = { name: "email", capabilities: {} as never, send, reply: vi.fn() } as Channel;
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
        .map(([key, r]) => ({ key, subject: r.subject, body: r.body })),
    claim: async ({ key, subject, body }) => {
      if (log.has(key)) return false;
      log.set(key, { status: "pending", attempts: 0, subject, body });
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
    ...overrides,
  };
  const configure = (patch: Partial<ChannelSetting>) => (current = { ...current, ...patch });
  return { deps, log, sent, send, configure, settings: () => current };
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

  it("sends nothing while email is off, not set up, or links would go nowhere", async () => {
    const off = setup([notifiable("r1", "failed", "2026-11-30T08:00:00Z")], {
      readSettings: async () => setting({ enabled: false }),
    });
    expect(await notifyOnce(off.deps)).toEqual({ skipped: "off" });

    const noKey = setup([], { channelFor: () => null });
    expect(await notifyOnce(noKey.deps)).toEqual({ skipped: "not_configured" });

    const noUrl = setup([notifiable("r1", "failed", "2026-11-30T08:00:00Z")], {
      appUrl: () => {
        throw new Error("NEXT_PUBLIC_APP_URL is required");
      },
    });
    expect(await notifyOnce(noUrl.deps)).toEqual({ skipped: "no_app_url" });
    expect(noUrl.send).not.toHaveBeenCalled();
    expect(noUrl.deps.advanceNotifiedThrough).not.toHaveBeenCalled();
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
    const noAddress = setup([], { readSettings: async () => setting({ ownerAddress: null }) });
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
