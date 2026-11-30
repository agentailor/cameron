import { normalizeOwner } from "@agentailor/agent-channels";
import { checkResendInbox, type InboxProblem } from "@agentailor/agent-channels/resend";
import * as settingRepo from "@/lib/repositories/channelSettingRepository";
import {
  EMAIL_CHANNEL,
  RESEND_API_KEY_ENV,
  type ChannelSetting,
  type ChannelSettingsInput,
} from "@/types/channels";

/** Problems the Check button and turning email on can report. */
export type EmailProblem = InboxProblem | "missing_api_key" | "missing_address";

export type EmailCheck =
  | { ok: true; inbox: { emailAddress: string; fromName: string | null } }
  | { ok: false; problem: EmailProblem; message: string };

export class EmailSettingsError extends Error {
  constructor(
    readonly field: keyof ChannelSettingsInput,
    message: string,
  ) {
    super(message);
    this.name = "EmailSettingsError";
  }
}

/** Presence only: the key's value never leaves the environment. */
export function apiKey(): string | null {
  return process.env[RESEND_API_KEY_ENV]?.trim() || null;
}

export async function readEmailSettings(): Promise<ChannelSetting> {
  return settingRepo.get(EMAIL_CHANNEL);
}

/** Validates both addresses as single plain addresses, and that they differ. */
export function parseEmailSettings(input: {
  ownerAddress?: unknown;
  channelAddress?: unknown;
  notifyNeedsYou?: unknown;
  notifyFailed?: unknown;
  includeFigures?: unknown;
}): ChannelSettingsInput {
  const address = (field: "ownerAddress" | "channelAddress", label: string) => {
    const raw = typeof input[field] === "string" ? (input[field] as string) : "";
    if (!raw.trim()) return null;
    const parsed = normalizeOwner(raw);
    if (!parsed) throw new EmailSettingsError(field, `${label} must be one plain email address.`);
    return parsed;
  };
  const ownerAddress = address("ownerAddress", "Your address");
  const channelAddress = address("channelAddress", "Cameron's address");
  if (ownerAddress && ownerAddress === channelAddress) {
    throw new EmailSettingsError("channelAddress", "Cameron's address must differ from yours.");
  }
  const flag = (value: unknown, fallback: boolean) =>
    typeof value === "boolean" ? value : fallback;
  return {
    ownerAddress,
    channelAddress,
    notifyNeedsYou: flag(input.notifyNeedsYou, true),
    notifyFailed: flag(input.notifyFailed, true),
    includeFigures: flag(input.includeFigures, false),
  };
}

/** Whether Cameron can read and write its inbox with the key in the environment. */
export async function checkEmail(channelAddress?: string | null): Promise<EmailCheck> {
  const key = apiKey();
  if (!key) {
    return {
      ok: false,
      problem: "missing_api_key",
      message: `Set ${RESEND_API_KEY_ENV} in Cameron's environment and restart it.`,
    };
  }
  const inbox = channelAddress ?? (await readEmailSettings()).channelAddress;
  if (!inbox) {
    return { ok: false, problem: "missing_address", message: "Enter Cameron's address first." };
  }
  const result = await checkResendInbox({ apiKey: key, inbox });
  if (!result.ok) return result;
  return {
    ok: true,
    inbox: { emailAddress: result.inbox.emailAddress, fromName: result.inbox.fromName },
  };
}

/**
 * Save the owner's fields. While email is on, a new Cameron address must pass the check first,
 * and clearing either address is refused.
 */
export async function saveEmailSettings(
  input: ChannelSettingsInput,
): Promise<
  { ok: true; setting: ChannelSetting } | { ok: false; check: Exclude<EmailCheck, { ok: true }> }
> {
  const current = await readEmailSettings();
  if (current.enabled) {
    if (!input.ownerAddress || !input.channelAddress) {
      return {
        ok: false,
        check: {
          ok: false,
          problem: "missing_address",
          message: "Turn email off before clearing an address.",
        },
      };
    }
    if (input.channelAddress !== current.channelAddress) {
      const check = await checkEmail(input.channelAddress);
      if (!check.ok) return { ok: false, check };
    }
  }
  return { ok: true, setting: await settingRepo.save(EMAIL_CHANNEL, input) };
}

/** Turning email on needs both addresses and a passing check; turning it off always works. */
export async function setEmailEnabled(
  enabled: boolean,
): Promise<
  { ok: true; setting: ChannelSetting } | { ok: false; check: Exclude<EmailCheck, { ok: true }> }
> {
  if (enabled) {
    const current = await readEmailSettings();
    if (!current.ownerAddress || !current.channelAddress) {
      return {
        ok: false,
        check: {
          ok: false,
          problem: "missing_address",
          message: "Enter your address and Cameron's address first.",
        },
      };
    }
    const check = await checkEmail(current.channelAddress);
    if (!check.ok) return { ok: false, check };
  }
  return { ok: true, setting: await settingRepo.setEnabled(EMAIL_CHANNEL, enabled) };
}
