import { describe, expect, it, vi } from "vitest";
import type { Channel } from "@agentailor/agent-channels";
import type { TaskRun } from "@agentailor/agent-tasks";
import type { NotificationRecord } from "@/lib/repositories/channelNotificationRepository";
import type { NotifiableRun } from "@/lib/repositories/taskRepository";
import type { ChannelSetting } from "@/types/channels";

// Every test passes its own deps; these only keep the real repositories (and Postgres) out.
vi.mock("@/lib/repositories/channelNotificationRepository", () => ({
  findByKeys: vi.fn(),
  claim: vi.fn(),
  markSent: vi.fn(),
  markFailed: vi.fn(),
}));
vi.mock("@/lib/repositories/channelSettingRepository", () => ({ get: vi.fn() }));
vi.mock("@/lib/repositories/taskRepository", () => ({ listNotifiable: vi.fn() }));

import { MAX_SEND_ATTEMPTS, notifyOnce, sendTestEmail, type NotifierDeps } from "./notifier";

const ENABLED_AT = new Date("2026-11-30T07:00:00Z");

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
    ...overrides,
  };
}

function notifiable(id: string, status: TaskRun["status"], at: string): NotifiableRun {
  return {
    run: {
      id,
      taskName: "weekly-digest",
      slot: new Date(at),
      trigger: "schedule",
      status,
      startedAt: new Date(at),
      attempts: 1,
    },
    summary: null,
    emailSummary: true,
  };
}

/** An in-memory notification log and a recording channel. */
function setup(runs: NotifiableRun[], overrides: Partial<NotifierDeps> = {}) {
  const log = new Map<string, NotificationRecord>();
  const sent: { subject: string; idempotencyKey?: string }[] = [];
  const send = vi.fn<Channel["send"]>(async (message) => {
    sent.push(message);
    return { id: `re-${sent.length}` };
  });
  const channel = { name: "email", capabilities: {} as never, send, reply: vi.fn() } as Channel;
  const deps: NotifierDeps = {
    readSettings: async () => setting(),
    listNotifiable: vi.fn(async () => runs),
    findByKeys: async (_c, keys) =>
      new Map(keys.filter((k) => log.has(k)).map((k) => [k, log.get(k)!])),
    claim: async ({ key }) => {
      if (log.has(key)) return false;
      log.set(key, { key, status: "pending", attempts: 0 });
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
    channelFor: () => channel,
    appUrl: () => "https://cameron.example.com",
    now: () => new Date("2026-11-30T10:00:00Z"),
    ...overrides,
  };
  return { deps, log, sent, send };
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

  it("sends oldest first", async () => {
    const { deps, sent } = setup([
      notifiable("new", "failed", "2026-11-30T09:00:00Z"),
      notifiable("old", "failed", "2026-11-30T08:00:00Z"),
    ]);

    await notifyOnce(deps);

    expect(sent.map((m) => m.idempotencyKey)).toEqual(["run:old:failed", "run:new:failed"]);
  });

  it("only looks at runs settled since email was turned on", async () => {
    const { deps } = setup([]);
    await notifyOnce(deps);
    expect(deps.listNotifiable).toHaveBeenCalledWith({ since: ENABLED_AT, limit: 50 });
  });

  it("retries a failed send on later ticks, then gives up", async () => {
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
