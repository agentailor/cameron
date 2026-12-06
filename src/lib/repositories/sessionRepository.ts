import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import db from "@/lib/database/db";
import { ownerSessions } from "@/lib/database/schema";
import { columnToDate, toColumnTimestamp } from "@/lib/database/timestamps";
import { isLiveOwnerSession } from "@/lib/auth/session";
import { MAX_USER_AGENT_CHARS } from "@/lib/security/events";
import type { OwnerSession } from "@/types/ownerSession";

/** The owner's sign-in sessions, looked up by token hash. docs/SIGN_IN.md. */

type SessionRow = typeof ownerSessions.$inferSelect;

function toDomain(row: SessionRow): OwnerSession {
  return {
    id: row.id,
    ownerEmail: row.ownerEmail,
    createdAt: columnToDate(row.createdAt),
    lastSeenAt: columnToDate(row.lastSeenAt),
    expiresAt: columnToDate(row.expiresAt),
    revokedAt: row.revokedAt ? columnToDate(row.revokedAt) : null,
    ip: row.ip,
    userAgent: row.userAgent,
  };
}

const column = (date: Date) => toColumnTimestamp(date.toISOString())!;

export async function create(input: {
  tokenHash: string;
  ownerEmail: string;
  createdAt: Date;
  expiresAt: Date;
  ip: string | null;
  userAgent: string | null;
}): Promise<OwnerSession> {
  const [row] = await db
    .insert(ownerSessions)
    .values({
      id: crypto.randomUUID(),
      tokenHash: input.tokenHash,
      ownerEmail: input.ownerEmail,
      createdAt: column(input.createdAt),
      lastSeenAt: column(input.createdAt),
      expiresAt: column(input.expiresAt),
      ip: input.ip,
      userAgent: input.userAgent?.slice(0, MAX_USER_AGENT_CHARS) ?? null,
    })
    .returning();
  return toDomain(row);
}

export async function findByTokenHash(tokenHash: string): Promise<OwnerSession | null> {
  const [row] = await db
    .select()
    .from(ownerSessions)
    .where(eq(ownerSessions.tokenHash, tokenHash))
    .limit(1);
  return row ? toDomain(row) : null;
}

export async function touch(id: string, at: Date): Promise<void> {
  await db
    .update(ownerSessions)
    .set({ lastSeenAt: column(at) })
    .where(and(eq(ownerSessions.id, id), isNull(ownerSessions.revokedAt)));
}

/** Ends a session. Returns false when it was already revoked or doesn't exist. */
export async function revoke(id: string, at: Date): Promise<boolean> {
  const rows = await db
    .update(ownerSessions)
    .set({ revokedAt: column(at) })
    .where(and(eq(ownerSessions.id, id), isNull(ownerSessions.revokedAt)))
    .returning({ id: ownerSessions.id });
  return rows.length > 0;
}

export async function findById(id: string): Promise<OwnerSession | null> {
  const [row] = await db.select().from(ownerSessions).where(eq(ownerSessions.id, id)).limit(1);
  return row ? toDomain(row) : null;
}

const countsFor = (owners: readonly string[], now: Date) => (s: OwnerSession) =>
  isLiveOwnerSession(s, owners, now);

/** Sessions of any listed owner address that still work, newest sign-in first. */
export async function listActive(owners: readonly string[], now: Date): Promise<OwnerSession[]> {
  const rows = await db
    .select()
    .from(ownerSessions)
    .where(and(isNull(ownerSessions.revokedAt), gt(ownerSessions.expiresAt, column(now))))
    .orderBy(desc(ownerSessions.createdAt));
  return rows.map(toDomain).filter(countsFor(owners, now));
}

/** Ends every active session of any listed owner address, in one transaction. Returns how many. */
export async function revokeAllActive(owners: readonly string[], now: Date): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(ownerSessions)
      .where(isNull(ownerSessions.revokedAt))
      .for("update");
    const ids = rows
      .map(toDomain)
      .filter(countsFor(owners, now))
      .map((s) => s.id);
    if (ids.length === 0) return 0;
    const ended = await tx
      .update(ownerSessions)
      .set({ revokedAt: column(now) })
      .where(and(inArray(ownerSessions.id, ids), isNull(ownerSessions.revokedAt)))
      .returning({ id: ownerSessions.id });
    return ended.length;
  });
}
