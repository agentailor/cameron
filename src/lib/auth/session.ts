/** Session tokens and the rules that end a session. Pure. docs/SIGN_IN.md ("Sessions"). */
import { createHash, randomBytes } from "node:crypto";
import { isOwner } from "./owner";

const DAY_MS = 24 * 60 * 60 * 1000;

/** A session ends this long after sign-in, however active. */
export const SESSION_MAX_AGE_MS = 30 * DAY_MS;
/** ...or after this long unused. */
export const SESSION_IDLE_MS = 7 * DAY_MS;
/** `last_seen_at` is written at most this often per session. */
export const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;

/** 32 random bytes, base64url: the cookie's value. Only its hash is stored. */
export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

/** SHA-256, hex. The token is random, so no salt or slow hash is needed. */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export interface SessionTimes {
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

export type SessionState = "active" | "revoked" | "expired" | "idle";

export function sessionState(session: SessionTimes, now: Date): SessionState {
  if (session.revokedAt) return "revoked";
  if (now.getTime() >= session.expiresAt.getTime()) return "expired";
  if (now.getTime() - session.lastSeenAt.getTime() >= SESSION_IDLE_MS) return "idle";
  return "active";
}

export function expiresAtFor(createdAt: Date): Date {
  return new Date(createdAt.getTime() + SESSION_MAX_AGE_MS);
}

export function shouldTouch(lastSeenAt: Date, now: Date): boolean {
  return now.getTime() - lastSeenAt.getTime() >= LAST_SEEN_THROTTLE_MS;
}

/** A session that works now: active, and signed in with an address still listed as an owner. */
export function isLiveOwnerSession(
  session: SessionTimes & { ownerEmail: string },
  owners: readonly string[],
  now: Date,
): boolean {
  return isOwner(session.ownerEmail, owners) && sessionState(session, now) === "active";
}
