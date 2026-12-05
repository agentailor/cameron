import { describe, expect, it } from "vitest";
import {
  LAST_SEEN_THROTTLE_MS,
  SESSION_IDLE_MS,
  SESSION_MAX_AGE_MS,
  expiresAtFor,
  hashSessionToken,
  newSessionToken,
  sessionState,
  shouldTouch,
} from "./session";
import { isWellFormedToken } from "./cookies";

const T0 = new Date("2026-12-01T10:00:00.000Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const session = (over: Partial<Parameters<typeof sessionState>[0]> = {}) => ({
  createdAt: T0,
  lastSeenAt: T0,
  expiresAt: expiresAtFor(T0),
  revokedAt: null,
  ...over,
});

describe("session tokens", () => {
  it("are random, well formed, and stored only as a hash", () => {
    const a = newSessionToken();
    const b = newSessionToken();
    expect(a).not.toBe(b);
    expect(isWellFormedToken(a)).toBe(true);
    const hash = hashSessionToken(a);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(a);
    expect(hashSessionToken(a)).toBe(hash);
    expect(hashSessionToken(b)).not.toBe(hash);
  });
});

describe("sessionState", () => {
  it("is active while used and young", () => {
    expect(sessionState(session(), at(60_000))).toBe("active");
  });

  it("expires at the absolute limit however active", () => {
    const s = session({ lastSeenAt: at(SESSION_MAX_AGE_MS - 1000) });
    expect(sessionState(s, at(SESSION_MAX_AGE_MS - 1))).toBe("active");
    expect(sessionState(s, at(SESSION_MAX_AGE_MS))).toBe("expired");
  });

  it("ends after the idle limit", () => {
    expect(sessionState(session(), at(SESSION_IDLE_MS - 1))).toBe("active");
    expect(sessionState(session(), at(SESSION_IDLE_MS))).toBe("idle");
  });

  it("a revoked session stays ended", () => {
    expect(sessionState(session({ revokedAt: at(1) }), at(2))).toBe("revoked");
  });

  it("idle is shorter than the absolute limit", () => {
    expect(SESSION_IDLE_MS).toBeLessThan(SESSION_MAX_AGE_MS);
  });
});

describe("shouldTouch", () => {
  it("writes last seen at most once per throttle period", () => {
    expect(shouldTouch(T0, at(LAST_SEEN_THROTTLE_MS - 1))).toBe(false);
    expect(shouldTouch(T0, at(LAST_SEEN_THROTTLE_MS))).toBe(true);
  });
});
