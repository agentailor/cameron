import type { Channel, ReplyTarget } from "@agentailor/agent-channels";
import { getAppUrl } from "@/lib/config/app-url";
import * as notificationRepo from "@/lib/repositories/channelNotificationRepository";
import * as settingRepo from "@/lib/repositories/channelSettingRepository";
import * as taskRepo from "@/lib/repositories/taskRepository";
import * as messageRepo from "@/lib/repositories/channelMessageRepository";
import * as writeRecordRepo from "@/lib/repositories/writeRecordRepository";
import { countWrites } from "@/lib/tasks/home";
import { runAnswerOf } from "@/lib/tasks/view";
import type { WriteCounts } from "@/types/home";
import { EMAIL_CHANNEL, type ChannelSetting } from "@/types/channels";
import { emailChannel } from "./email";
import { markdownToEmailHtml } from "./emailHtml";
import {
  heldForOwner,
  pendingCallsOf,
  planRunNotification,
  planRunReply,
  planTestNotification,
  type ReplyContext,
  type PlannedNotification,
} from "./notifications";

/**
 * Cameron's outbox: every tick, email the owner about runs whose status changed since the last
 * tick. Reads run state, so it doesn't matter which code path paused, failed or finished a run,
 * and a restart loses nothing. A watermark (`notified_through`) means a toggle switched on only
 * affects runs from then on. An email run gets a reply in its own thread instead of an alert.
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
  /**
   * What an email run's reply says, read from its thread while it is the thread's latest run:
   * the answer (its last agent message with text, uncapped; null when it wrote none) and the
   * calls it paused on. A later message's run writes to the same thread, so after one the summary
   * saved on this run is its answer, and nothing is pending.
   */
  replyContextFor: (
    run: Pick<taskRepo.AppRun, "id" | "ref">,
    summary: string | null,
  ) => Promise<ReplyContext>;
  writesFor: (runId: string) => Promise<WriteCounts>;
  /** The message an email run answers: where its replies go. Null if it is gone. */
  replyTargetFor: (runId: string) => Promise<ReplyTarget | null>;
}

const NO_WRITES: WriteCounts = { written: 0, connected: 0, granted: 0, failed: 0 };

const replyContextFor: NotifierDeps["replyContextFor"] = async (run, summary) => {
  const fallback: ReplyContext = { answer: summary, pending: [] };
  if (!run.ref) return fallback;
  const latest = await taskRepo.findRunByThread(run.ref);
  if (latest?.id !== run.id) return fallback;
  // Imported here: the agent service reaches the checkpointer, which alerts never need.
  const { fetchThreadHistory } = await import("@/services/agentService");
  const history = (await fetchThreadHistory(run.ref)).filter((m) => m.type !== "error");
  const answer = runAnswerOf({ isLatest: true, messages: history, saved: summary });
  return { answer, pending: pendingCallsOf(history) };
};

async function writesFor(runId: string): Promise<WriteCounts> {
  return countWrites(await writeRecordRepo.outlinesForRuns([runId])).get(runId) ?? NO_WRITES;
}

async function replyTargetFor(runId: string): Promise<ReplyTarget | null> {
  const run = await taskRepo.getRun(runId);
  if (!run || run.sourceKind !== "channel" || !run.sourceRef) return null;
  const threadId = await messageRepo.getProviderThread(run.taskName, run.sourceRef);
  return threadId ? { id: run.sourceRef, threadId } : null;
}

export const defaultDeps: NotifierDeps = {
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
  replyContextFor,
  writesFor,
  replyTargetFor,
};

export type NotifyResult =
  | { skipped: "off" | "not_configured" }
  | {
      sent: string[];
      failed: string[];
      /** No usable app URL (CAMERON_APP_URL unset in production, or invalid): alerts are skipped, not sent later; replies still go. */
      alertsSkipped?: true;
    };

type SendDeps = Pick<NotifierDeps, "markSent" | "markFailed" | "now" | "replyTargetFor">;

/**
 * Send a claimed email exactly as stored, under its key, and record how it went. A reply goes into
 * its run's email thread; one whose message is gone is sent as a new email to the owner.
 */
async function sendStored(
  channel: Channel,
  email: notificationRepo.PendingNotification,
  deps: SendDeps,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    // A reply carries the agent's markdown; its HTML part is rendered from the stored text, so a
    // retry sends the same content under the same key.
    const message = {
      subject: email.subject,
      text: email.body,
      ...(email.kind === "reply" ? { html: markdownToEmailHtml(email.body) } : {}),
      idempotencyKey: email.key,
    };
    const target =
      email.kind === "reply" && email.runId ? await deps.replyTargetFor(email.runId) : null;
    const { id } = target
      ? await channel.reply(target, message)
      : await channel.send({ ...message, subject: message.subject || "From Cameron" });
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

const stored = (p: PlannedNotification): notificationRepo.PendingNotification => ({
  key: p.key,
  kind: p.kind,
  runId: p.runId,
  subject: p.message.subject,
  body: p.message.text,
});

type PlannedDeps = Pick<
  NotifierDeps,
  "claim" | "now" | "markSent" | "markFailed" | "replyTargetFor"
>;

/** Claim and send one planned email. `claimed: false` if its key was taken (nothing sent). */
export async function sendPlanned(
  channel: Channel,
  planned: PlannedNotification,
  deps: PlannedDeps = defaultDeps,
): Promise<{ claimed: false } | { claimed: true; ok: boolean }> {
  if (!(await claimPlanned(planned, deps))) return { claimed: false };
  return { claimed: true, ok: (await sendStored(channel, stored(planned), deps)).ok };
}

/** The app URL, or null when it isn't usable (unset in production, or invalid). */
export function appUrlOrNull(deps: Pick<NotifierDeps, "appUrl"> = defaultDeps): string | null {
  try {
    return deps.appUrl();
  } catch {
    return null;
  }
}

/** Why there is no app URL, for the log. */
function appUrlProblem(deps: Pick<NotifierDeps, "appUrl"> = defaultDeps): string {
  try {
    deps.appUrl();
    return "the app URL is unavailable.";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export async function notifyOnce(deps: NotifierDeps = defaultDeps): Promise<NotifyResult> {
  const settings = await deps.readSettings();
  if (!settings.enabled || !settings.enabledAt) return { skipped: "off" };
  const channel = deps.channelFor(settings);
  if (!channel) return { skipped: "not_configured" };
  const appUrl = appUrlOrNull(deps);

  const tickStart = deps.now();
  const result: { sent: string[]; failed: string[]; alertsSkipped?: true } = {
    sent: [],
    failed: [],
  };
  if (!appUrl) result.alertsSkipped = true;
  const record = (key: string, ok: boolean) => (ok ? result.sent : result.failed).push(key);

  // Earlier emails that didn't go: resent exactly as first claimed.
  for (const email of await deps.listRetryable(EMAIL_CHANNEL, MAX_SEND_ATTEMPTS)) {
    record(email.key, (await sendStored(channel, email, deps)).ok);
  }

  // Runs whose status changed since the watermark, under today's settings.
  const mark = (settings.notifiedThrough ?? settings.enabledAt).getTime();
  const after = new Date(Math.max(settings.enabledAt.getTime(), mark - OVERLAP_MS));
  const runs = await deps.listNotifiable({ after, limit: CANDIDATE_LIMIT });
  // Paused moments after the owner acted on it: re-read on later ticks until it's due.
  let heldFrom: Date | null = null;
  for (const r of runs) {
    if (heldForOwner(r.run, tickStart)) {
      if (!heldFrom || r.settledAt < heldFrom) heldFrom = r.settledAt;
      continue;
    }
    let planned: PlannedNotification | null;
    if (r.run.sourceKind === "channel") {
      const [context, writes] = await Promise.all([
        deps.replyContextFor(r.run, r.summary),
        deps.writesFor(r.run.id),
      ]);
      planned = planRunReply({ run: r.run, ...context, writes, appUrl });
    } else {
      // An alert is a headline and a link; without the link it says nothing useful.
      planned = appUrl ? planRunNotification({ ...r, settings, appUrl }) : null;
    }
    if (!planned || !(await claimPlanned(planned, deps))) continue;
    record(planned.key, (await sendStored(channel, stored(planned), deps)).ok);
  }

  // A full page leaves the rest for the next tick; otherwise everything up to now is done, except
  // a held run, which the watermark stays at (keys keep the re-read from emailing twice).
  const page = runs.length === CANDIDATE_LIMIT ? runs[runs.length - 1].settledAt : tickStart;
  const through = heldFrom && heldFrom < page ? heldFrom : page;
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
        const skip =
          "skipped" in result
            ? result.skipped
            : result.alertsSkipped
              ? "alerts_skipped"
              : undefined;
        if (skip === "alerts_skipped" && lastSkip !== skip) {
          console.warn(`[email] No alerts are sent: ${appUrlProblem()}`);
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
  if (settings.ownerAddresses.length === 0 || !settings.channelAddress) {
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
  const appUrl = appUrlOrNull(deps) ?? "(set CAMERON_APP_URL)";
  const planned = planTestNotification(deps.now(), appUrl);
  await claimPlanned(planned, deps);
  const outcome = await sendStored(channel, stored(planned), deps);
  return outcome.ok
    ? { ok: true, to: settings.ownerAddresses[0] }
    : { ok: false, problem: "send_failed", message: outcome.error };
}
