import type { OutboundMessage } from "@agentailor/agent-channels";
import type { TaskRun } from "@agentailor/agent-tasks";
import type { NotificationKind } from "@/lib/repositories/channelNotificationRepository";
import type { ChannelSetting } from "@/types/channels";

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
};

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
        `Email settings: ${appUrl}/email`,
        "",
        FOOTER,
      ].join("\n\n"),
    },
  };
}
