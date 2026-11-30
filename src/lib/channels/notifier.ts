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
 * Cameron's outbox: every tick, email the owner about runs whose status changed since the last
 * tick. Reads run state, so it doesn't matter which code path paused, failed or finished a run,
 * and a restart loses nothing. A watermark (`notified_through`) means a toggle switched on only
 * affects runs from then on.
 */

export const NOTIFY_INTERVAL_MS = 30_000;
/** A send that keeps failing is given up after this many attempts; its error stays on the row. */
export const MAX_SEND_ATTEMPTS = 5;
/** Runs looked at per tick, oldest change first; the rest wait for the next tick. */
export const CANDIDATE_LIMIT = 50;
/**
 * Each tick re-reads this far behind its watermark, for a status write that committed late with
 * an earlier timestamp. Keys dedupe the overlap.
 */
export const OVERLAP_MS = 2 * 60_000;

export interface NotifierDeps {
  readSettings: () => Promise<ChannelSetting>;
  listNotifiable: typeof taskRepo.listNotifiable;
  listRetryable: typeof notificationRepo.listRetryable;
  claim: typeof notificationRepo.claim;
  markSent: typeof notificationRepo.markSent;
  markFailed: typeof notificationRepo.markFailed;
  advanceNotifiedThrough: typeof settingRepo.advanceNotifiedThrough;
  channelFor: (setting: ChannelSetting) => Channel | null;
  appUrl: () => string;
  now: () => Date;
}

const defaultDeps: NotifierDeps = {
  readSettings: () => settingRepo.get(EMAIL_CHANNEL),
  listNotifiable: taskRepo.listNotifiable,
  listRetryable: notificationRepo.listRetryable,
  claim: notificationRepo.claim,
  markSent: notificationRepo.markSent,
  markFailed: notificationRepo.markFailed,
  advanceNotifiedThrough: settingRepo.advanceNotifiedThrough,
  channelFor: emailChannel,
  appUrl: getAppUrl,
  now: () => new Date(),
};

export type NotifyResult =
  | { skipped: "off" | "not_configured" | "no_app_url" }
  | { sent: string[]; failed: string[] };

type SendDeps = Pick<NotifierDeps, "markSent" | "markFailed" | "now">;

/** Send a claimed email exactly as stored, under its key, and record how it went. */
async function sendStored(
  channel: Channel,
  email: notificationRepo.PendingNotification,
  deps: SendDeps,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const { id } = await channel.send({
      subject: email.subject,
      text: email.body,
      idempotencyKey: email.key,
    });
    await deps.markSent(EMAIL_CHANNEL, email.key, id, deps.now());
    return { ok: true, id };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await deps.markFailed(EMAIL_CHANNEL, email.key, message);
    return { ok: false, error: message };
  }
}

/** Claim a new email under its key (false if the key exists), with the content retries reuse. */
function claimPlanned(planned: PlannedNotification, deps: Pick<NotifierDeps, "claim" | "now">) {
  return deps.claim({
    channel: EMAIL_CHANNEL,
    key: planned.key,
    kind: planned.kind,
    runId: planned.runId,
    subject: planned.message.subject,
    body: planned.message.text,
    now: deps.now(),
  });
}

const stored = (p: PlannedNotification) => ({
  key: p.key,
  subject: p.message.subject,
  body: p.message.text,
});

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

  const tickStart = deps.now();
  const result = { sent: [] as string[], failed: [] as string[] };
  const record = (key: string, ok: boolean) => (ok ? result.sent : result.failed).push(key);

  // Earlier emails that didn't go: resent exactly as first claimed.
  for (const email of await deps.listRetryable(EMAIL_CHANNEL, MAX_SEND_ATTEMPTS)) {
    record(email.key, (await sendStored(channel, email, deps)).ok);
  }

  // Runs whose status changed since the watermark, under today's settings.
  const mark = (settings.notifiedThrough ?? settings.enabledAt).getTime();
  const after = new Date(Math.max(settings.enabledAt.getTime(), mark - OVERLAP_MS));
  const runs = await deps.listNotifiable({ after, limit: CANDIDATE_LIMIT });
  for (const r of runs) {
    const planned = planRunNotification({ ...r, settings, appUrl });
    if (!planned || !(await claimPlanned(planned, deps))) continue;
    record(planned.key, (await sendStored(channel, stored(planned), deps)).ok);
  }

  // A full page leaves the rest for the next tick; otherwise everything up to now is done.
  const through = runs.length === CANDIDATE_LIMIT ? runs[runs.length - 1].settledAt : tickStart;
  await deps.advanceNotifiedThrough(EMAIL_CHANNEL, through);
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
  const planned = planTestNotification(deps.now(), appUrl);
  await claimPlanned(planned, deps);
  const outcome = await sendStored(channel, stored(planned), deps);
  return outcome.ok
    ? { ok: true, to: settings.ownerAddress }
    : { ok: false, problem: "send_failed", message: outcome.error };
}
