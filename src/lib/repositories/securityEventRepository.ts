import { and, desc, eq, inArray, lt, or, type SQL } from "drizzle-orm";
import db from "@/lib/database/db";
import { securityEvents } from "@/lib/database/schema";
import { columnTimestampToIso, toColumnTimestamp } from "@/lib/database/timestamps";
import {
  checkSecurityEvent,
  type SecurityEventInput,
  type SecurityEventKind,
  type SecurityEventRefusal,
} from "@/lib/security/events";
import type { SecurityEvent, SecurityEventCursor, SecurityEventPage } from "@/types/securityEvent";

/**
 * The security log. INSERT-ONLY: there is no update or delete here, and the table's triggers
 * refuse both (docs/SECURITY_LOG.md).
 */

type SecurityEventRow = typeof securityEvents.$inferSelect;

export const MAX_LIST_LIMIT = 200;

/** An event the catalog refuses; nothing was written. */
export class InvalidSecurityEventError extends Error {
  constructor(
    readonly reason: SecurityEventRefusal,
    message: string,
  ) {
    super(message);
    this.name = "InvalidSecurityEventError";
  }
}

function toDomain(row: SecurityEventRow): SecurityEvent {
  return {
    id: row.id,
    occurredAt: new Date(columnTimestampToIso(row.occurredAt)),
    kind: row.kind,
    sessionId: row.sessionId,
    ip: row.ip,
    userAgent: row.userAgent,
    detail: (row.detail ?? {}) as Record<string, unknown>,
  };
}

/** Records one event, checked against the catalog first; throws {@link InvalidSecurityEventError}. */
export async function record(input: SecurityEventInput): Promise<SecurityEvent> {
  const checked = checkSecurityEvent(input);
  if (!checked.ok) throw new InvalidSecurityEventError(checked.reason, checked.message);
  const [row] = await db
    .insert(securityEvents)
    .values({
      id: crypto.randomUUID(),
      occurredAt: toColumnTimestamp(new Date().toISOString())!,
      ...checked.event,
    })
    .returning();
  return toDomain(row);
}

/** Events strictly after the cursor in (occurredAt DESC, id DESC); `occurredAt` as a column literal. */
export function listWhere(
  cursor: SecurityEventCursor | null,
  kinds?: readonly SecurityEventKind[],
): SQL | undefined {
  const conditions: (SQL | undefined)[] = [];
  if (kinds && kinds.length > 0) conditions.push(inArray(securityEvents.kind, [...kinds]));
  if (cursor) {
    conditions.push(
      or(
        lt(securityEvents.occurredAt, cursor.occurredAt),
        and(eq(securityEvents.occurredAt, cursor.occurredAt), lt(securityEvents.id, cursor.id)),
      ),
    );
  }
  return conditions.length > 0 ? and(...conditions) : undefined;
}

/** One page of the log, newest first, paged by cursor like the thread list. */
export async function list(
  options: {
    limit?: number;
    cursor?: SecurityEventCursor | null;
    kinds?: readonly SecurityEventKind[];
  } = {},
): Promise<SecurityEventPage> {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 50), 1), MAX_LIST_LIMIT);
  const cursorValue = options.cursor ? toColumnTimestamp(options.cursor.occurredAt) : null;
  const cursor =
    options.cursor && cursorValue ? { occurredAt: cursorValue, id: options.cursor.id } : null;

  const rows = await db
    .select()
    .from(securityEvents)
    .where(listWhere(cursor, options.kinds))
    .orderBy(desc(securityEvents.occurredAt), desc(securityEvents.id))
    .limit(limit);

  const last = rows[rows.length - 1];
  return {
    rows: rows.map(toDomain),
    nextCursor:
      rows.length === limit && last
        ? { occurredAt: columnTimestampToIso(last.occurredAt), id: last.id }
        : null,
  };
}
