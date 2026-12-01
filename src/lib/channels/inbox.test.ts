import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelSetting } from "@/types/channels";

const h = vi.hoisted(() => ({
  setting: null as unknown as ChannelSetting,
  key: "re_test" as string | undefined,
  pollers: [] as {
    opts: Record<string, unknown>;
    tick: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  }[],
  failInterruptedMessage: vi.fn(),
}));

vi.mock("@agentailor/agent-channels", () => ({
  DEFAULT_HANDLER_TIMEOUT_MS: 600_000,
  createInboxPoller: vi.fn((opts: Record<string, unknown>) => {
    const poller = {
      opts,
      tick: vi.fn(async () => ({ handled: [], failed: [], rejected: [], interrupted: [] })),
      stop: vi.fn(async () => {}),
    };
    h.pollers.push(poller);
    return poller;
  }),
}));
vi.mock("@agentailor/agent-channels/resend", () => ({
  createResendAdapter: vi.fn((opts: unknown) => ({ resend: opts })),
}));
vi.mock("@/lib/repositories/channelSettingRepository", () => ({
  get: vi.fn(async () => h.setting),
}));
vi.mock("@/lib/repositories/channelMessageRepository", () => ({ channelMessageStore: {} }));
vi.mock("@/lib/tasks/scheduler", () => ({
  policyForRun: vi.fn(async () => ({ timeoutMs: 120_000, maxRetries: 0 })),
}));
vi.mock("./emailSettings", () => ({ apiKey: () => h.key }));
vi.mock("./email", () => ({
  emailChannel: (s: ChannelSetting) => (h.key && s.channelAddress ? { name: "email" } : null),
}));
vi.mock("./inbound", () => ({
  handleEmail: vi.fn(),
  failInterruptedMessage: h.failInterruptedMessage,
}));

import { pollInboxOnce, stopInbox } from "./inbox";

const ENABLED_AT = new Date("2026-11-30T15:01:04Z");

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
    notifiedThrough: null,
    ...overrides,
  };
}

beforeEach(async () => {
  await stopInbox();
  h.pollers.length = 0;
  h.setting = setting();
  h.key = "re_test";
  vi.clearAllMocks();
});

describe("pollInboxOnce", () => {
  it("reads nothing while email is off, or without a key or an inbox", async () => {
    h.setting = setting({ enabled: false });
    await pollInboxOnce();
    h.setting = setting({ enabledAt: null });
    await pollInboxOnce();
    h.setting = setting({ channelAddress: null });
    await pollInboxOnce();
    h.setting = setting();
    h.key = undefined;
    await pollInboxOnce();
    expect(h.pollers).toHaveLength(0);
  });

  it("builds one poller and ticks it each pass while nothing changes", async () => {
    await pollInboxOnce();
    await pollInboxOnce();
    expect(h.pollers).toHaveLength(1);
    expect(h.pollers[0].tick).toHaveBeenCalledTimes(2);
    expect(h.pollers[0].opts.adapter).toEqual({
      resend: { apiKey: "re_test", inbox: "cameron@example.com" },
    });
    expect(h.pollers[0].opts.handlerTimeoutMs).toBe(120_000);
  });

  it("rebuilds the poller when the key or an address changes, stopping the old one", async () => {
    await pollInboxOnce();
    h.setting = setting({ channelAddress: "other@example.com" });
    await pollInboxOnce();
    h.key = "re_rotated";
    await pollInboxOnce();
    h.setting = setting({
      channelAddress: "other@example.com",
      ownerAddresses: ["new@example.com", "owner@example.com"],
    });
    await pollInboxOnce();

    expect(h.pollers).toHaveLength(4);
    expect(h.pollers.slice(0, 3).every((p) => p.stop.mock.calls.length === 1)).toBe(true);
    expect(h.pollers[3].stop).not.toHaveBeenCalled();
  });

  it("ignores mail from before email was turned on, read each pass", async () => {
    await pollInboxOnce();
    const notBefore = h.pollers[0].opts.notBefore as () => Promise<Date | null>;
    expect(await notBefore()).toEqual(ENABLED_AT);
    const later = new Date("2026-12-01T09:00:00Z");
    h.setting = setting({ enabledAt: later });
    expect(await notBefore()).toEqual(later);
  });

  it("gives the poller every owner address, read each pass", async () => {
    h.setting = setting({ ownerAddresses: ["owner@example.com", "invoices@example.org"] });
    await pollInboxOnce();
    const owner = h.pollers[0].opts.owner as () => Promise<string[]>;
    expect(await owner()).toEqual(["owner@example.com", "invoices@example.org"]);
  });

  it("fails the run of a message the poller reports interrupted", async () => {
    h.failInterruptedMessage.mockResolvedValue(undefined);
    await pollInboxOnce();
    const onInterrupted = h.pollers[0].opts.onInterrupted as (claim: object) => void;
    onInterrupted({ messageId: "m1", error: "The process stopped." });
    expect(h.failInterruptedMessage).toHaveBeenCalledWith("m1", "The process stopped.");
  });
});
