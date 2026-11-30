import type { Channel } from "@agentailor/agent-channels";
import { getAppUrl } from "@/lib/config/app-url";
import * as notificationRepo from "@/lib/repositories/channelNotificationRepository";
import * as settingRepo from "@/lib/repositories/channelSettingRepository";
import * as taskRepo from "@/lib/repositories/taskRepository";
import { EMAIL_CHANNEL, type ChannelSetting } from "@/types/channels";
import { emailChannel } from "./email";
import {
  planRunNotification,
  planTestNotification,
  type PlannedNotification,
} from "./notifications";

/**
 * Cameron's outbox: every tick, email the owner about runs that settled since email was turned on.
 * Reads run state, so it doesn't matter which code path paused, failed or finished a run, and a
 * restart loses nothing.
 */

export const NOTIFY_INTERVAL_MS = 30_000;
/** A send that keeps failing is given up after this many attempts; its error stays on the row. */
export const MAX_SEND_ATTEMPTS = 5;
/** Settled runs looked at per tick, most recent first. */
export const CANDIDATE_LIMIT = 50;

export interface NotifierDeps {
  readSettings: () => Promise<ChannelSetting>;
  listNotifiable: typeof taskRepo.listNotifiable;
  findByKeys: typeof notificationRepo.findByKeys;
  claim: typeof notificationRepo.claim;
  markSent: typeof notificationRepo.markSent;
  markFailed: typeof notificationRepo.markFailed;
  channelFor: (setting: ChannelSetting) => Channel | null;
  appUrl: () => string;
  now: () => Date;
}

const defaultDeps: NotifierDeps = {
  readSettings: () => settingRepo.get(EMAIL_CHANNEL),
  listNotifiable: taskRepo.listNotifiable,
  findByKeys: notificationRepo.findByKeys,
  claim: notificationRepo.claim,
  markSent: notificationRepo.markSent,
  markFailed: notificationRepo.markFailed,
  channelFor: emailChannel,
  appUrl: getAppUrl,
  now: () => new Date(),
};

export type NotifyResult =
  | { skipped: "off" | "not_configured" | "no_app_url" }
  | { sent: string[]; failed: string[] };

/** Send one planned email under its key: claimed once, retried while under the attempt cap. */
export async function deliver(
  channel: Channel,
  planned: PlannedNotification,
  deps: Pick<NotifierDeps, "claim" | "markSent" | "markFailed" | "now">,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  await deps.claim({
    channel: EMAIL_CHANNEL,
    key: planned.key,
    kind: planned.kind,
    runId: planned.runId,
    now: deps.now(),
  });
  try {
    const { id } = await channel.send({ ...planned.message, idempotencyKey: planned.key });
    await deps.markSent(EMAIL_CHANNEL, planned.key, id, deps.now());
    return { ok: true, id };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await deps.markFailed(EMAIL_CHANNEL, planned.key, message);
    return { ok: false, error: message };
  }
}

export async function notifyOnce(deps: NotifierDeps = defaultDeps): Promise<NotifyResult> {
  const settings = await deps.readSettings();
  if (!settings.enabled || !settings.enabledAt) return { skipped: "off" };
  const channel = deps.channelFor(settings);
  if (!channel) return { skipped: "not_configured" };
  let appUrl: string;
  try {
    appUrl = deps.appUrl();
  } catch {
    return { skipped: "no_app_url" }; // links would go nowhere
  }

  const runs = await deps.listNotifiable({ since: settings.enabledAt, limit: CANDIDATE_LIMIT });
  const planned = runs
    .map((r) => planRunNotification({ ...r, settings, appUrl }))
    .filter((p): p is PlannedNotification => p !== null);
  const existing = await deps.findByKeys(
    EMAIL_CHANNEL,
    planned.map((p) => p.key),
  );

  const result = { sent: [] as string[], failed: [] as string[] };
  // Oldest first, so alerts arrive in the order things happened.
  for (const p of planned.reverse()) {
    const row = existing.get(p.key);
    if (row?.status === "sent" || (row && row.attempts >= MAX_SEND_ATTEMPTS)) continue;
    const outcome = await deliver(channel, p, deps);
    (outcome.ok ? result.sent : result.failed).push(p.key);
  }
  return result;
}

let timer: ReturnType<typeof setInterval> | undefined;
let running: Promise<unknown> | undefined;
let lastSkip: string | undefined;

/** One notifier per process. Email is off until the owner turns it on, so this sends nothing by default. */
export function startNotifier(): void {
  if (timer) return;
  const tick = () => {
    running ??= notifyOnce()
      .then((result) => {
        const skip = "skipped" in result ? result.skipped : undefined;
        if (skip === "no_app_url" && lastSkip !== skip) {
          console.warn("[email] NEXT_PUBLIC_APP_URL is not set, so no alerts are sent.");
        }
        lastSkip = skip;
        if ("failed" in result && result.failed.length > 0) {
          console.warn(
            `[email] ${result.failed.length} alert(s) failed to send; retried next tick.`,
          );
        }
      })
      .catch((error) => console.error("[email] Notifier tick failed:", error))
      .finally(() => (running = undefined));
  };
  tick();
  timer = setInterval(tick, NOTIFY_INTERVAL_MS);
  timer.unref?.();
}

export function stopNotifier(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}

export type TestEmailResult =
  | { ok: true; to: string }
  | { ok: false; problem: "missing_address" | "not_configured" | "send_failed"; message: string };

/** The Send test email button: works whether email is on or off, so the owner can try it first. */
export async function sendTestEmail(deps: NotifierDeps = defaultDeps): Promise<TestEmailResult> {
  const settings = await deps.readSettings();
  if (!settings.ownerAddress || !settings.channelAddress) {
    return {
      ok: false,
      problem: "missing_address",
      message: "Save your address and Cameron's address first.",
    };
  }
  const channel = deps.channelFor(settings);
  if (!channel) {
    return {
      ok: false,
      problem: "not_configured",
      message: "Set RESEND_API_KEY in Cameron's environment and restart it.",
    };
  }
  let appUrl: string;
  try {
    appUrl = deps.appUrl();
  } catch {
    appUrl = "(set NEXT_PUBLIC_APP_URL)";
  }
  const outcome = await deliver(channel, planTestNotification(deps.now(), appUrl), deps);
  return outcome.ok
    ? { ok: true, to: settings.ownerAddress }
    : { ok: false, problem: "send_failed", message: outcome.error };
}
