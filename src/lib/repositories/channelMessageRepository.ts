import { and, asc, eq, inArray } from "drizzle-orm";
import type {
  ChannelStore,
  ClaimedMessage,
  ClaimStatus,
  SenderVerdict,
} from "@agentailor/agent-channels";
import db from "@/lib/database/db";
import { channelMessages } from "@/lib/database/schema";
import { columnToDate, toColumnTimestamp } from "@/lib/database/timestamps";

/**
 * Every inbound message a channel's poller claimed. The ONLY ORM seam for `channel_message`, and
 * the `ChannelStore` the poller runs on: `(channel, message_id)` is unique, so a claim is one
 * insert that does nothing if the row exists.
 */

type Row = typeof channelMessages.$inferSelect;

function column(date: Date): string {
  return toColumnTimestamp(date.toISOString())!;
}

function toDomain(row: Row): ClaimedMessage {
  return {
    channel: row.channel,
    messageId: row.messageId,
    threadId: row.threadId,
    verdict: row.verdict as SenderVerdict,
    receivedAt: columnToDate(row.receivedAt),
    claimedAt: columnToDate(row.claimedAt),
    status: row.status as ClaimStatus,
    ...(row.error ? { error: row.error } : {}),
    ...(row.settledAt ? { settledAt: columnToDate(row.settledAt) } : {}),
  };
}

const processing = (channel: string, messageId: string) =>
  and(
    eq(channelMessages.channel, channel),
    eq(channelMessages.messageId, messageId),
    eq(channelMessages.status, "processing"),
  );

export const channelMessageStore: ChannelStore = {
  async known(channel, ids) {
    if (ids.length === 0) return new Set();
    const rows = await db
      .select({ messageId: channelMessages.messageId })
      .from(channelMessages)
      .where(
        and(eq(channelMessages.channel, channel), inArray(channelMessages.messageId, [...ids])),
      );
    return new Set(rows.map((r) => r.messageId));
  },

  async claim(input) {
    const rows = await db
      .insert(channelMessages)
      .values({
        channel: input.channel,
        messageId: input.messageId,
        threadId: input.threadId,
        verdict: input.verdict,
        receivedAt: column(input.receivedAt),
        claimedAt: column(input.claimedAt),
        status: "processing",
      })
      .onConflictDoNothing({ target: [channelMessages.channel, channelMessages.messageId] })
      .returning({ messageId: channelMessages.messageId });
    return rows.length > 0;
  },

  async settle(channel, messageId, write) {
    const rows = await db
      .update(channelMessages)
      .set({
        status: write.status,
        error: write.error ?? null,
        settledAt: column(write.settledAt),
      })
      .where(processing(channel, messageId))
      .returning({ messageId: channelMessages.messageId });
    return rows.length > 0;
  },

  async release(channel, messageId) {
    const rows = await db
      .delete(channelMessages)
      .where(processing(channel, messageId))
      .returning({ messageId: channelMessages.messageId });
    return rows.length > 0;
  },

  async listProcessing(channel) {
    const rows = await db
      .select()
      .from(channelMessages)
      .where(and(eq(channelMessages.channel, channel), eq(channelMessages.status, "processing")))
      .orderBy(asc(channelMessages.claimedAt));
    return rows.map(toDomain);
  },
};
