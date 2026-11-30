import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelSetting } from "@/types/channels";

const repo = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn(),
  setEnabled: vi.fn(),
}));
const resend = vi.hoisted(() => ({ checkResendInbox: vi.fn() }));

vi.mock("@/lib/repositories/channelSettingRepository", () => repo);
vi.mock("@agentailor/agent-channels/resend", () => resend);

import {
  EmailSettingsError,
  checkEmail,
  parseEmailSettings,
  saveEmailSettings,
  setEmailEnabled,
} from "./emailSettings";

const OWNER = "owner@example.com";
const CAMERON = "cameron@example.com";

function setting(overrides: Partial<ChannelSetting> = {}): ChannelSetting {
  return {
    channel: "email",
    enabled: false,
    enabledAt: null,
    ownerAddress: OWNER,
    channelAddress: CAMERON,
    notifyNeedsYou: true,
    notifyFailed: true,
    includeFigures: false,
    notifiedThrough: null,
    ...overrides,
  };
}

const passing = {
  ok: true,
  inbox: { id: "inbox-1", emailAddress: CAMERON, fromName: "Cameron" },
};

beforeEach(() => {
  vi.stubEnv("RESEND_API_KEY", "re_test");
  repo.get.mockResolvedValue(setting());
  repo.save.mockImplementation(async (_c, input) => setting(input));
  repo.setEnabled.mockImplementation(async (_c, enabled) => setting({ enabled }));
  resend.checkResendInbox.mockResolvedValue(passing);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("parseEmailSettings", () => {
  it("normalizes both addresses and fills the defaults", () => {
    expect(
      parseEmailSettings({ ownerAddress: " Owner@Example.com ", channelAddress: CAMERON }),
    ).toEqual({
      ownerAddress: OWNER,
      channelAddress: CAMERON,
      notifyNeedsYou: true,
      notifyFailed: true,
      includeFigures: false,
    });
  });

  it("keeps an empty address as unset", () => {
    expect(parseEmailSettings({ ownerAddress: "  " }).ownerAddress).toBeNull();
  });

  it.each([
    [{ ownerAddress: "Owner <owner@example.com>" }, "ownerAddress"],
    [{ ownerAddress: "a@x.io, b@x.io" }, "ownerAddress"],
    [{ channelAddress: "not an address" }, "channelAddress"],
    [{ ownerAddress: OWNER, channelAddress: "OWNER@example.com" }, "channelAddress"],
  ])("refuses %j", (input, field) => {
    expect(() => parseEmailSettings(input)).toThrow(EmailSettingsError);
    try {
      parseEmailSettings(input);
    } catch (e) {
      expect((e as EmailSettingsError).field).toBe(field);
    }
  });
});

describe("checkEmail", () => {
  it("names the variable when the key isn't set, without calling Resend", async () => {
    vi.stubEnv("RESEND_API_KEY", "");

    expect(await checkEmail()).toMatchObject({ ok: false, problem: "missing_api_key" });
    expect(resend.checkResendInbox).not.toHaveBeenCalled();
  });

  it("needs Cameron's address", async () => {
    repo.get.mockResolvedValue(setting({ channelAddress: null }));
    expect(await checkEmail()).toMatchObject({ ok: false, problem: "missing_address" });
  });

  it("checks the saved inbox with the key from the environment", async () => {
    expect(await checkEmail()).toEqual({
      ok: true,
      inbox: { emailAddress: CAMERON, fromName: "Cameron" },
    });
    expect(resend.checkResendInbox).toHaveBeenCalledWith({ apiKey: "re_test", inbox: CAMERON });
  });
});

describe("setEmailEnabled", () => {
  it("turns on only after both addresses and a passing check", async () => {
    expect(await setEmailEnabled(true)).toMatchObject({ ok: true });
    expect(repo.setEnabled).toHaveBeenCalledWith("email", true);
  });

  it("refuses to turn on without both addresses", async () => {
    repo.get.mockResolvedValue(setting({ ownerAddress: null }));

    expect(await setEmailEnabled(true)).toMatchObject({
      ok: false,
      check: { problem: "missing_address" },
    });
    expect(repo.setEnabled).not.toHaveBeenCalled();
  });

  it("refuses to turn on when the check fails", async () => {
    resend.checkResendInbox.mockResolvedValue({
      ok: false,
      problem: "inbox_agent_enabled",
      message: "agent on",
    });

    expect(await setEmailEnabled(true)).toMatchObject({
      ok: false,
      check: { problem: "inbox_agent_enabled" },
    });
    expect(repo.setEnabled).not.toHaveBeenCalled();
  });

  it("always turns off, without a check", async () => {
    vi.stubEnv("RESEND_API_KEY", "");

    expect(await setEmailEnabled(false)).toMatchObject({ ok: true });
    expect(resend.checkResendInbox).not.toHaveBeenCalled();
  });
});

describe("saveEmailSettings", () => {
  const input = parseEmailSettings({ ownerAddress: OWNER, channelAddress: CAMERON });

  it("saves freely while email is off", async () => {
    expect(await saveEmailSettings({ ...input, channelAddress: null })).toMatchObject({ ok: true });
  });

  it("while on, refuses to clear an address", async () => {
    repo.get.mockResolvedValue(setting({ enabled: true }));

    expect(await saveEmailSettings({ ...input, ownerAddress: null })).toMatchObject({
      ok: false,
      check: { problem: "missing_address" },
    });
    expect(repo.save).not.toHaveBeenCalled();
  });

  it("while on, checks a new Cameron address before saving it", async () => {
    repo.get.mockResolvedValue(setting({ enabled: true }));
    resend.checkResendInbox.mockResolvedValue({
      ok: false,
      problem: "inbox_not_found",
      message: "no inbox",
    });

    const result = await saveEmailSettings({ ...input, channelAddress: "other@example.com" });

    expect(result).toMatchObject({ ok: false, check: { problem: "inbox_not_found" } });
    expect(repo.save).not.toHaveBeenCalled();
  });

  it("while on, saves toggles without a check", async () => {
    repo.get.mockResolvedValue(setting({ enabled: true }));

    expect(await saveEmailSettings({ ...input, includeFigures: true })).toMatchObject({
      ok: true,
    });
    expect(resend.checkResendInbox).not.toHaveBeenCalled();
  });
});
