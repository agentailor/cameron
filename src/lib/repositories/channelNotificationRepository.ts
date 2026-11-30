import { and, eq, inArray, sql } from "drizzle-orm";
import db from "@/lib/database/db";
import { channelNotifications } from "@/lib/database/schema";
import { toColumnTimestamp } from "@/lib/database/timestamps";

/**
 * The log of emails sent to the owner, one row per key. The ONLY ORM seam for
 * `channel_notification`. Claiming a key is one insert that does nothing if it exists.
 */

export type NotificationKind = "needs_you" | "failed" | "summary" | "test";
export type NotificationStatus = "pending" | "sent" | "failed";

export interface NotificationRecord {
  key: string;
  status: NotificationStatus;
  attempts: number;
}

function column(date: Date): string {
  return toColumnTimestamp(date.toISOString())!;
}

/** The rows that exist for these keys. */
export async function findByKeys(
  channel: string,
  keys: readonly string[],
): Promise<Map<string, NotificationRecord>> {
  if (keys.length === 0) return new Map();
  const rows = await db
    .select({
      key: channelNotifications.key,
      status: channelNotifications.status,
      attempts: channelNotifications.attempts,
    })
    .from(channelNotifications)
    .where(
      and(eq(channelNotifications.channel, channel), inArray(channelNotifications.key, [...keys])),
    );
  return new Map(rows.map((r) => [r.key, { ...r, status: r.status as NotificationStatus }]));
}

/** Insert a `pending` row unless the key exists. True if this call created it. */
export async function claim(input: {
  channel: string;
  key: string;
  kind: NotificationKind;
  runId: string | null;
  now: Date;
}): Promise<boolean> {
  const rows = await db
    .insert(channelNotifications)
    .values({
      channel: input.channel,
      key: input.key,
      kind: input.kind,
      runId: input.runId,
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
