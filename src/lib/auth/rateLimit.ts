/**
 * Backoff on sign-in, per key (the client's address when a trusted proxy names it, else one
 * global key). In memory: a restart clears it. docs/SIGN_IN.md ("Rate limiting").
 */

/** Starts allowed per key in one window. */
export const MAX_STARTS_PER_WINDOW = 30;
export const START_WINDOW_MS = 10 * 60 * 1000;
/** Failed callbacks allowed before backoff begins. */
export const FREE_FAILURES = 3;
/** The first wait; doubles with each failure after that. */
export const BACKOFF_BASE_MS = 15 * 1000;
/** Capped so a stranger can't lock the owner out for long on the global key. */
export const BACKOFF_MAX_MS = 5 * 60 * 1000;
/** Failures are forgotten after this long without one. */
export const FAILURE_MEMORY_MS = 60 * 60 * 1000;
/** Beyond this many keys, stale ones are pruned. */
const PRUNE_AT = 1000;

interface Entry {
  windowStart: number;
  starts: number;
  failures: number;
  lastFailure: number;
  blockedUntil: number;
  /** Whether a refusal was already logged for the current block. */
  refusalLogged: boolean;
}

export type LimitResult = { ok: true } | { ok: false; retryAfterMs: number; firstRefusal: boolean };

export class SignInLimiter {
  private entries = new Map<string, Entry>();

  private entry(key: string, now: number): Entry {
    let e = this.entries.get(key);
    if (e && e.failures > 0 && now - e.lastFailure >= FAILURE_MEMORY_MS) {
      e.failures = 0;
    }
    if (!e) {
      if (this.entries.size >= PRUNE_AT) this.prune(now);
      e = {
        windowStart: now,
        starts: 0,
        failures: 0,
        lastFailure: 0,
        blockedUntil: 0,
        refusalLogged: false,
      };
      this.entries.set(key, e);
    }
    return e;
  }

  private refuse(e: Entry, until: number, now: number): LimitResult {
    const firstRefusal = !e.refusalLogged;
    e.refusalLogged = true;
    return { ok: false, retryAfterMs: until - now, firstRefusal };
  }

  /** Whether a callback may proceed: false while backing off. Counts nothing. */
  check(key: string, now: number): LimitResult {
    const e = this.entry(key, now);
    if (now < e.blockedUntil) return this.refuse(e, e.blockedUntil, now);
    return { ok: true };
  }

  /** A sign-in start: refused while backing off or past the window's budget. */
  start(key: string, now: number): LimitResult {
    const blocked = this.check(key, now);
    if (!blocked.ok) return blocked;
    const e = this.entry(key, now);
    if (now - e.windowStart >= START_WINDOW_MS) {
      e.windowStart = now;
      e.starts = 0;
    }
    if (e.starts >= MAX_STARTS_PER_WINDOW) {
      return this.refuse(e, e.windowStart + START_WINDOW_MS, now);
    }
    e.starts += 1;
    e.refusalLogged = false;
    return { ok: true };
  }

  /** A refused or failed callback. */
  fail(key: string, now: number): void {
    const e = this.entry(key, now);
    e.failures += 1;
    e.lastFailure = now;
    if (e.failures > FREE_FAILURES) {
      const wait = Math.min(
        BACKOFF_BASE_MS * 2 ** (e.failures - FREE_FAILURES - 1),
        BACKOFF_MAX_MS,
      );
      e.blockedUntil = now + wait;
      e.refusalLogged = false;
    }
  }

  /** The owner signed in: forget this key's failures. */
  succeed(key: string): void {
    this.entries.delete(key);
  }

  private prune(now: number): void {
    for (const [key, e] of this.entries) {
      const idle =
        now >= e.blockedUntil &&
        now - e.windowStart >= START_WINDOW_MS &&
        (e.failures === 0 || now - e.lastFailure >= FAILURE_MEMORY_MS);
      if (idle) this.entries.delete(key);
    }
  }
}

// On globalThis: each route bundle has its own copy of this module.
const LIMITER = Symbol.for("cameron.auth.signInLimiter");

export function signInLimiter(): SignInLimiter {
  const store = globalThis as { [LIMITER]?: SignInLimiter };
  return (store[LIMITER] ??= new SignInLimiter());
}
