import { eq, inArray } from "drizzle-orm";
import db from "@/lib/database/db";
import { columnToDate } from "@/lib/database/timestamps";
import { mcpServerIdentity } from "@/lib/database/schema";
import type { IconType } from "@/lib/mcp/serverIdentity";

/**
 * Persistence for what each server says about itself and its icon. The ONLY ORM seam for
 * `mcp_server_identity`. Listing never reads the icon bytes; {@link getIcon} does.
 */

export interface ServerIdentity {
  serverId: string;
  title: string | null;
  description: string | null;
  websiteUrl: string | null;
  version: string | null;
  infoHash: string;
  iconType: IconType | null;
  iconSource: "server" | "favicon" | null;
  iconCheckedAt: Date;
  updatedAt: Date;
}

export interface ServerIdentityWrite extends Omit<ServerIdentity, "iconCheckedAt" | "updatedAt"> {
  iconData: Uint8Array | null;
  iconCheckedAt: Date;
}

const summaryColumns = {
  serverId: mcpServerIdentity.serverId,
  title: mcpServerIdentity.title,
  description: mcpServerIdentity.description,
  websiteUrl: mcpServerIdentity.websiteUrl,
  version: mcpServerIdentity.version,
  infoHash: mcpServerIdentity.infoHash,
  iconType: mcpServerIdentity.iconType,
  iconSource: mcpServerIdentity.iconSource,
  iconCheckedAt: mcpServerIdentity.iconCheckedAt,
  updatedAt: mcpServerIdentity.updatedAt,
};

type SummaryRow = Omit<typeof mcpServerIdentity.$inferSelect, "iconData">;

function toDomain(row: SummaryRow): ServerIdentity {
  return {
    ...row,
    iconType: row.iconType as IconType | null,
    iconSource: row.iconSource as ServerIdentity["iconSource"],
    iconCheckedAt: columnToDate(row.iconCheckedAt),
    updatedAt: columnToDate(row.updatedAt),
  };
}

export async function get(serverId: string): Promise<ServerIdentity | null> {
  const rows = await db
    .select(summaryColumns)
    .from(mcpServerIdentity)
    .where(eq(mcpServerIdentity.serverId, serverId))
    .limit(1);
  return rows[0] ? toDomain(rows[0]) : null;
}

export async function listByServerIds(serverIds: string[]): Promise<ServerIdentity[]> {
  if (serverIds.length === 0) return [];
  const rows = await db
    .select(summaryColumns)
    .from(mcpServerIdentity)
    .where(inArray(mcpServerIdentity.serverId, serverIds));
  return rows.map(toDomain);
}

/** The icon's bytes and type, or null when the server has none (or doesn't exist). */
export async function getIcon(
  serverId: string,
): Promise<{ type: IconType; bytes: Uint8Array; updatedAt: Date } | null> {
  const rows = await db
    .select({
      type: mcpServerIdentity.iconType,
      data: mcpServerIdentity.iconData,
      updatedAt: mcpServerIdentity.updatedAt,
    })
    .from(mcpServerIdentity)
    .where(eq(mcpServerIdentity.serverId, serverId))
    .limit(1);
  const row = rows[0];
  if (!row?.type || !row.data) return null;
  return {
    type: row.type as IconType,
    bytes: new Uint8Array(Buffer.from(row.data, "base64")),
    updatedAt: columnToDate(row.updatedAt),
  };
}

/**
 * Writes the row. A server deleted meanwhile is a foreign-key failure, which is swallowed by
 * the caller: there is nothing to record for it.
 */
export async function upsert(identity: ServerIdentityWrite): Promise<void> {
  const now = new Date().toISOString();
  const values = {
    title: identity.title,
    description: identity.description,
    websiteUrl: identity.websiteUrl,
    version: identity.version,
    infoHash: identity.infoHash,
    iconType: identity.iconType,
    iconData: identity.iconData ? Buffer.from(identity.iconData).toString("base64") : null,
    iconSource: identity.iconSource,
    iconCheckedAt: identity.iconCheckedAt.toISOString(),
    updatedAt: now,
  };
  await db
    .insert(mcpServerIdentity)
    .values({ serverId: identity.serverId, ...values })
    .onConflictDoUpdate({ target: mcpServerIdentity.serverId, set: values });
}
