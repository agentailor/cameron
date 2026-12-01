import { and, eq, isNull, lt, or } from "drizzle-orm";
import db from "@/lib/database/db";
import { channelSettings } from "@/lib/database/schema";
import { columnToDate, toColumnTimestamp } from "@/lib/database/timestamps";
import type { ChannelSetting, ChannelSettingsInput } from "@/types/channels";

/** What the owner set per channel. The ONLY ORM seam for `channel_setting`. */

type Row = typeof channelSettings.$inferSelect;

function column(date: Date): string {
  return toColumnTimestamp(date.toISOString())!;
}

function toDomain(row: Row): ChannelSetting {
  return {
    channel: row.channel,
    enabled: row.enabled,
    enabledAt: row.enabledAt ? columnToDate(row.enabledAt) : null,
    ownerAddresses: row.ownerAddresses,
    channelAddress: row.channelAddress,
    notifyNeedsYou: row.notifyNeedsYou,
    notifyFailed: row.notifyFailed,
    includeFigures: row.includeFigures,
    redactLinks: row.redactLinks,
    redactEmails: row.redactEmails,
    notifiedThrough: row.notifiedThrough ? columnToDate(row.notifiedThrough) : null,
  };
}

/** A channel never saved reads as off, with nothing set. */
export function defaultSetting(channel: string): ChannelSetting {
  return {
    channel,
    enabled: false,
    enabledAt: null,
    ownerAddresses: [],
    channelAddress: null,
    notifyNeedsYou: true,
    notifyFailed: true,
    includeFigures: false,
    redactLinks: true,
    redactEmails: true,
    notifiedThrough: null,
  };
}

export async function get(channel: string): Promise<ChannelSetting> {
  const [row] = await db.select().from(channelSettings).where(eq(channelSettings.channel, channel));
  return row ? toDomain(row) : defaultSetting(channel);
}

/** Save the owner's fields, validated by the caller. Doesn't change whether it is on. */
export async function save(channel: string, input: ChannelSettingsInput): Promise<ChannelSetting> {
  const set = { ...input, updatedAt: column(new Date()) };
  const [row] = await db
    .insert(channelSettings)
    .values({ channel, enabled: false, enabledAt: null, ...set })
    .onConflictDoUpdate({ target: channelSettings.channel, set })
    .returning();
  return toDomain(row);
}

/** Move the outbox's watermark forward; never back. */
export async function advanceNotifiedThrough(channel: string, to: Date): Promise<void> {
  const at = column(to);
  await db
    .update(channelSettings)
    .set({ notifiedThrough: at })
    .where(
      and(
        eq(channelSettings.channel, channel),
        or(isNull(channelSettings.notifiedThrough), lt(channelSettings.notifiedThrough, at)),
      ),
    );
}

/**
 * Turning a channel on starts its clock now: mail received while it was off is never read, and
 * runs that settled while it was off are never emailed.
 */
export async function setEnabled(channel: string, enabled: boolean): Promise<ChannelSetting> {
  const now = column(new Date());
  const at = enabled ? now : null;
  const set = { enabled, enabledAt: at, notifiedThrough: at, updatedAt: now };
  const [row] = await db
    .insert(channelSettings)
    .values({ channel, ...set })
    .onConflictDoUpdate({ target: channelSettings.channel, set })
    .returning();
  return toDomain(row);
}
