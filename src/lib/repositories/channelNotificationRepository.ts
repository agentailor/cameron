import { and, asc, eq, inArray, lt, sql } from "drizzle-orm";
import db from "@/lib/database/db";
import { channelNotifications } from "@/lib/database/schema";
import { toColumnTimestamp } from "@/lib/database/timestamps";

/**
 * The log of emails sent to the owner, one row per key. The ONLY ORM seam for
 * `channel_notification`. Claiming a key is one insert that does nothing if it exists.
 */

/** `reply`: an answer in an email run's own thread, not an alert. */
export type NotificationKind =
  | "needs_you"
  | "failed"
  | "summary"
  | "test"
  | "reply"
  /** Unverified mail went unread; at most one a day. */
  | "unverified";
export type NotificationStatus = "pending" | "sent" | "failed";

function column(date: Date): string {
  return toColumnTimestamp(date.toISOString())!;
}

/** An email whose send hasn't succeeded yet, with the content it was first claimed with. */
export interface PendingNotification {
  key: string;
  kind: NotificationKind;
  runId: string | null;
  subject: string;
  body: string;
}

/** Rows still to send: pending (e.g. a crash mid-send) or failed, under the attempt cap. */
export async function listRetryable(
  channel: string,
  maxAttempts: number,
): Promise<PendingNotification[]> {
  return db
    .select({
      key: channelNotifications.key,
      kind: sql<NotificationKind>`${channelNotifications.kind}`,
      runId: channelNotifications.runId,
      subject: channelNotifications.subject,
      body: channelNotifications.body,
    })
    .from(channelNotifications)
    .where(
      and(
        eq(channelNotifications.channel, channel),
        inArray(channelNotifications.status, ["pending", "failed"]),
        lt(channelNotifications.attempts, maxAttempts),
      ),
    )
    .orderBy(asc(channelNotifications.createdAt));
}

/**
 * Insert a `pending` row with the email's content unless the key exists. True if this call
 * created it. The content is what every retry sends, so the idempotency key always matches it.
 */
export async function claim(input: {
  channel: string;
  key: string;
  kind: NotificationKind;
  runId: string | null;
  subject: string;
  body: string;
  now: Date;
}): Promise<boolean> {
  const rows = await db
    .insert(channelNotifications)
    .values({
      channel: input.channel,
      key: input.key,
      kind: input.kind,
      runId: input.runId,
      subject: input.subject,
      body: input.body,
      status: "pending",
      createdAt: column(input.now),
    })
    .onConflictDoNothing({ target: [channelNotifications.channel, channelNotifications.key] })
    .returning({ key: channelNotifications.key });
  return rows.length > 0;
}

export async function markSent(channel: string, key: string, providerId: string, now: Date) {
  await db
    .update(channelNotifications)
    .set({
      status: "sent",
      providerId,
      error: null,
      attempts: sql`${channelNotifications.attempts} + 1`,
      sentAt: column(now),
    })
    .where(and(eq(channelNotifications.channel, channel), eq(channelNotifications.key, key)));
}

export async function markFailed(channel: string, key: string, error: string) {
  await db
    .update(channelNotifications)
    .set({ status: "failed", error, attempts: sql`${channelNotifications.attempts} + 1` })
    .where(and(eq(channelNotifications.channel, channel), eq(channelNotifications.key, key)));
}
