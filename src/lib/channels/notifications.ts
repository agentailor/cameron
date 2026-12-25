import type { OutboundMessage } from "@agentailor/agent-channels";
import type { TaskRun } from "@agentailor/agent-tasks";
import type { NotificationKind } from "@/lib/repositories/channelNotificationRepository";
import type { ChannelSetting } from "@/types/channels";
import { connectedCalls } from "@/lib/tasks/writes";
import type { WriteCounts } from "@/types/home";
import type { AIMessageData, MessageResponse } from "@/types/message";

/** An email to send, and the key that makes it go once. */
export interface PlannedNotification {
  key: string;
  kind: NotificationKind;
  runId: string | null;
  message: OutboundMessage;
}

const FOOTER = "Cameron · email never approves anything; decisions are made in the app.";

const WAITING_ON: Record<string, string> = {
  approval: "It needs your approval to continue.",
  server_request: "A connected server asked a question only you can answer.",
  question: "Cameron has a question for you.",
};

/** How long after the owner acted on a run in the app a new pause waits before it's emailed. */
export const QUIET_AFTER_OWNER_MS = 10 * 60_000;

/**
 * Whether a paused run's email waits: the owner acted on it in the app moments ago (Run now, a
 * resume), so they likely see the pause there. If it is still the same pause once the quiet time
 * is over, it's emailed then; if they acted meanwhile, that pause is never emailed. Failed and
 * finished runs are never held.
 */
export function heldForOwner(
  run: Pick<TaskRun, "status"> & { ownerActedAt?: Date },
  now: Date,
): boolean {
  if (run.status !== "paused" || !run.ownerActedAt) return false;
  return now.getTime() - run.ownerActedAt.getTime() < QUIET_AFTER_OWNER_MS;
}

export function runUrl(appUrl: string, runId: string): string {
  return `${appUrl}/tasks/runs/${encodeURIComponent(runId)}`;
}

function body(lines: (string | null | undefined | false)[], link: string): string {
  return [...lines.filter(Boolean), `Open the run: ${link}`, "", FOOTER].join("\n\n");
}

/**
 * What to email about a settled run, if anything. Without `includeFigures` a message is a headline
 * and a link: the run's error and summary can carry amounts, so they stay in the app.
 */
export function planRunNotification(input: {
  run: TaskRun;
  summary: string | null;
  emailSummary: boolean;
  settings: Pick<ChannelSetting, "notifyNeedsYou" | "notifyFailed" | "includeFigures">;
  appUrl: string;
}): PlannedNotification | null {
  const { run, summary, settings } = input;
  const link = runUrl(input.appUrl, run.id);
  const name = run.taskName;

  if (run.status === "paused" && settings.notifyNeedsYou) {
    const waiting = WAITING_ON[run.pauseReason ?? ""] ?? "It stopped and is waiting for you.";
    return {
      key: `run:${run.id}:paused:${run.startedAt.toISOString()}`,
      kind: "needs_you",
      runId: run.id,
      message: { subject: `${name} is waiting for you`, text: body([waiting], link) },
    };
  }
  if (run.status === "failed" && settings.notifyFailed) {
    const detail = settings.includeFigures && run.error ? `Error: ${run.error}` : null;
    return {
      key: `run:${run.id}:failed`,
      kind: "failed",
      runId: run.id,
      message: {
        subject: `${name} failed`,
        text: body(["The run stopped before it finished.", detail], link),
      },
    };
  }
  if (run.status === "done" && input.emailSummary) {
    const text = settings.includeFigures && summary ? summary : "Its summary is on the run page.";
    return {
      key: `run:${run.id}:done`,
      kind: "summary",
      runId: run.id,
      message: { subject: `${name} finished`, text: body([text], link) },
    };
  }
  return null;
}

/** Longest answer put in a reply; the run page has the rest. */
export const MAX_REPLY_CHARS = 20_000;

function capped(text: string): string {
  return text.length > MAX_REPLY_CHARS
    ? `${text.slice(0, MAX_REPLY_CHARS)}\n\n[Cut here: the full answer is on the run page.]`
    : text;
}

function written(writes: WriteCounts): string | null {
  if (writes.written + writes.connected + writes.failed === 0) return null;
  // "0 changes" is worth saying when a write failed, not when the run only used connected tools.
  const parts =
    writes.written > 0 || writes.connected === 0
      ? [`${writes.written} change${writes.written === 1 ? "" : "s"} written`]
      : [];
  if (writes.connected > 0) parts.push(connectedCalls(writes.connected));
  if (writes.granted > 0) parts.push(`${writes.granted} without asking`);
  if (writes.failed > 0) parts.push(`${writes.failed} failed`);
  const where =
    writes.written > 0 || writes.connected === 0
      ? "Every change is listed on the run page, where a logged expense can be undone."
      : "Every call is listed on the run page.";
  return `${parts.join(", ")}. ${where}`;
}

/** A call a run paused on, as its reply names it. */
export interface PendingCall {
  name: string;
  args: Record<string, unknown>;
}

/** What an email run's reply is built from, besides its writes. */
export interface ReplyContext {
  answer: string | null;
  pending: PendingCall[];
}

/** The calls waiting for approval in a thread, as the chat marks them. */
export function pendingCallsOf(messages: MessageResponse[]): PendingCall[] {
  const pending: PendingCall[] = [];
  for (const m of messages) {
    if (m.type !== "ai") continue;
    const data = m.data as AIMessageData;
    const ids = new Set(data.pendingToolCallIds ?? []);
    for (const call of data.tool_calls ?? []) {
      if (call.id && ids.has(call.id)) pending.push({ name: call.name, args: call.args ?? {} });
    }
  }
  return pending;
}

/** Most fields shown per pending call, and the longest value. */
const MAX_PENDING_FIELDS = 8;
const MAX_PENDING_VALUE = 80;

function shownValue(value: unknown): string | null {
  if (typeof value === "string") {
    const v = value.replace(/\s+/g, " ").trim();
    return v.length > MAX_PENDING_VALUE ? `${v.slice(0, MAX_PENDING_VALUE - 1)}…` : v;
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null; // nested values stay on the run page
}

/** "Waiting for your approval:" and one line per call: its tool and its plain arguments. */
function pendingLines(pending: PendingCall[]): string | null {
  if (pending.length === 0) return null;
  const lines = pending.map((call) => {
    const fields = Object.entries(call.args)
      .filter(([key]) => key !== "fileKey")
      .map(([key, value]) => [key, shownValue(value)] as const)
      .filter((entry): entry is readonly [string, string] => entry[1] !== null && entry[1] !== "")
      .slice(0, MAX_PENDING_FIELDS)
      .map(([key, value]) => `${key}: ${value}`);
    return `- \`${call.name}\`${fields.length > 0 ? ` (${fields.join(", ")})` : ""}`;
  });
  return [`Waiting for your approval:`, ...lines].join("\n");
}

function replyBody(
  lines: (string | null | undefined | false)[],
  appUrl: string | null,
  runId: string,
) {
  const link = appUrl ? `Open the run: ${runUrl(appUrl, runId)}` : "Open Cameron to see the run.";
  return [...lines.filter(Boolean), link, "", FOOTER].join("\n\n");
}

/**
 * The reply to an email run, in its own thread: the actual answer, whatever `includeFigures` says,
 * because the owner asked by email. Keyed per settle, so a resumed run that pauses again replies
 * again. The subject is left to the thread.
 */
export function planRunReply(input: {
  run: TaskRun;
  answer: string | null;
  /** The calls it paused on; named in a paused run's reply. */
  pending?: PendingCall[];
  writes: WriteCounts;
  appUrl: string | null;
}): PlannedNotification | null {
  const { run, answer, appUrl } = input;
  const key = `run:${run.id}:reply:${run.status}:${run.startedAt.toISOString()}`;
  const plan = (lines: (string | null | undefined | false)[]): PlannedNotification => ({
    key,
    kind: "reply",
    runId: run.id,
    message: { subject: "", text: replyBody(lines, appUrl, run.id) },
  });
  if (run.status === "done") {
    return plan([answer ? capped(answer) : "Done.", written(input.writes)]);
  }
  if (run.status === "paused") {
    const waiting = WAITING_ON[run.pauseReason ?? ""] ?? "It stopped and is waiting for you.";
    return plan([
      answer && capped(answer),
      pendingLines(input.pending ?? []),
      `${waiting} Email can't approve anything: decide in the app.`,
      written(input.writes),
    ]);
  }
  if (run.status === "failed") {
    return plan([
      "This stopped before it finished." + (run.error ? ` ${run.error}` : ""),
      written(input.writes),
    ]);
  }
  return null;
}

/**
 * The notice for mail from the owner's address that failed the sender check, which Cameron never
 * reads. Keyed by day: a flood of forged mail sends one notice, not one each. A new email, not a
 * reply: the message it is about may be forged. Names nothing from that message.
 */
export function planUnverifiedNotice(input: {
  now: Date;
  appUrl: string | null;
}): PlannedNotification {
  const day = input.now.toISOString().slice(0, 10);
  const lines = [
    "An email from your address reached Cameron but failed the sender check, so Cameron didn't " +
      "read it.",
    "If you sent it, your mail provider or a forwarding service may be the cause: send it again " +
      "directly from your own mailbox. If you didn't, someone may be sending mail as you.",
    "Cameron sends this notice at most once a day.",
  ];
  return {
    key: `unverified:${day}`,
    kind: "unverified",
    runId: null,
    message: {
      subject: "An email Cameron didn't read",
      text: [
        ...lines,
        ...(input.appUrl ? [`Email settings: ${input.appUrl}/settings/email`] : []),
        "",
        FOOTER,
      ].join("\n\n"),
    },
  };
}

/**
 * The reply to a message that arrived while the conversation's earlier run waits on the owner: a
 * paused run can't take a new message, so this one isn't read.
 */
export function planBusyReply(input: {
  messageId: string;
  openRun: Pick<TaskRun, "id" | "status">;
  appUrl: string | null;
}): PlannedNotification {
  const { openRun, appUrl } = input;
  const why =
    openRun.status === "paused"
      ? "This conversation is still waiting for you in the app, so this message wasn't read."
      : "Cameron is still working on this conversation, so this message wasn't read.";
  return {
    key: `message:${input.messageId}:busy`,
    kind: "reply",
    runId: openRun.id,
    message: {
      subject: "",
      text: replyBody([why, "Send it again once that run is finished."], appUrl, openRun.id),
    },
  };
}

/** The Send test email button's message. A fresh key each time: every click sends. */
export function planTestNotification(now: Date, appUrl: string): PlannedNotification {
  return {
    key: `test:${now.toISOString()}`,
    kind: "test",
    runId: null,
    message: {
      subject: "Test from Cameron",
      text: [
        "This is a test. When a task needs you, fails, or finishes with its summary turned on, " +
          "Cameron writes to this address.",
        `Email settings: ${appUrl}/settings/email`,
        "",
        FOOTER,
      ].join("\n\n"),
    },
  };
}
