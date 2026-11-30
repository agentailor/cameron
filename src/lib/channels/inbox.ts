import {
  DEFAULT_HANDLER_TIMEOUT_MS,
  createInboxPoller,
  type InboxPoller,
} from "@agentailor/agent-channels";
import { createResendAdapter } from "@agentailor/agent-channels/resend";
import * as settingRepo from "@/lib/repositories/channelSettingRepository";
import { channelMessageStore } from "@/lib/repositories/channelMessageRepository";
import { policyForRun } from "@/lib/tasks/scheduler";
import { EMAIL_CHANNEL, type ChannelSetting } from "@/types/channels";
import { apiKey } from "./emailSettings";
import { emailChannel } from "./email";
import { failInterruptedMessage, handleEmail } from "./inbound";

/**
 * The email inbox: every minute while email is on, read new mail from the owner and run it. The
 * package's poller does the claiming; this loop only rebuilds it when the addresses or the key
 * change, and skips while email is off. SERVER ONLY.
 */

export const INBOX_INTERVAL_MS = 60_000;

let current: { signature: string; poller: InboxPoller } | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let running: Promise<unknown> | undefined;

function signatureOf(setting: ChannelSetting, key: string): string {
  return JSON.stringify([key, setting.channelAddress, setting.ownerAddresses]);
}

async function pollerFor(setting: ChannelSetting): Promise<InboxPoller | null> {
  const key = apiKey();
  const channel = emailChannel(setting);
  if (!key || !setting.channelAddress || !channel) return null;
  const signature = signatureOf(setting, key);
  if (current?.signature === signature) return current.poller;

  await current?.poller.stop();
  const { timeoutMs } = await policyForRun({ sourceKind: "channel", taskName: EMAIL_CHANNEL });
  const poller = createInboxPoller({
    adapter: createResendAdapter({ apiKey: key, inbox: setting.channelAddress }),
    store: channelMessageStore,
    owner: async () => (await settingRepo.get(EMAIL_CHANNEL)).ownerAddresses,
    handle: async (message, ctx) => {
      await handleEmail(message, ctx, channel);
    },
    handlerTimeoutMs: timeoutMs ?? DEFAULT_HANDLER_TIMEOUT_MS,
    notBefore: async () => (await settingRepo.get(EMAIL_CHANNEL)).enabledAt,
    onRejected: (m) => console.warn(`[email] Rejected message ${m.messageId}: ${m.reason}.`),
    onInterrupted: (claim) => {
      failInterruptedMessage(claim.messageId, claim.error ?? "Interrupted.").catch((error) =>
        console.error(`[email] Failing the run for ${claim.messageId} failed:`, error),
      );
    },
    onError: (error, { phase, messageId }) =>
      console.error(`[email] ${phase} failed${messageId ? ` (${messageId})` : ""}:`, error),
  });
  current = { signature, poller };
  return poller;
}

/** One pass: nothing while email is off or not set up. */
export async function pollInboxOnce(): Promise<void> {
  const setting = await settingRepo.get(EMAIL_CHANNEL);
  if (!setting.enabled || !setting.enabledAt) return;
  const poller = await pollerFor(setting);
  if (!poller) return;
  const result = await poller.tick();
  if ("handled" in result && result.failed.length > 0) {
    console.warn(`[email] ${result.failed.length} message(s) failed; see their runs.`);
  }
}

/** One inbox loop per process. Email is off until the owner turns it on, so this reads nothing by default. */
export function startInbox(): void {
  if (timer) return;
  const tick = () => {
    running ??= pollInboxOnce()
      .catch((error) => console.error("[email] Inbox pass failed:", error))
      .finally(() => (running = undefined));
  };
  tick();
  timer = setInterval(tick, INBOX_INTERVAL_MS);
  timer.unref?.();
}

export async function stopInbox(graceMs?: number): Promise<void> {
  if (timer) clearInterval(timer);
  timer = undefined;
  await current?.poller.stop(graceMs);
  current = undefined;
}
