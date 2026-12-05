/**
 * One sign-in attempt: the PKCE verifier, `state` and `nonce`, kept in a short-lived HttpOnly
 * cookie between the redirect to the provider and its callback. Pure.
 */

/** Long enough to sign in at the provider, short enough that a stale attempt is dropped. */
export const ATTEMPT_MAX_AGE_SECONDS = 10 * 60;

export interface SignInAttempt {
  state: string;
  nonce: string;
  verifier: string;
  /** Where to go once signed in: a path on this site. */
  returnTo: string;
  /** Epoch ms. */
  startedAt: number;
}

/** A path on this site, never another origin: `//host` and `/\host` are protocol-relative. */
export function safeReturnTo(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  if (/[\u0000-\u001f]/.test(raw)) return "/";
  if (raw === "/sign-in" || raw.startsWith("/sign-in?") || raw.startsWith("/api/auth/")) return "/";
  return raw.length > 2048 ? "/" : raw;
}

export function encodeAttempt(attempt: SignInAttempt): string {
  return Buffer.from(JSON.stringify(attempt), "utf8").toString("base64url");
}

/** The attempt, or null when the cookie is missing, malformed or older than its max age. */
export function decodeAttempt(raw: string | undefined, now: number): SignInAttempt | null {
  if (!raw || raw.length > 4096) return null;
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const a = value as Partial<SignInAttempt>;
  const strings = [a.state, a.nonce, a.verifier, a.returnTo];
  if (!strings.every((s) => typeof s === "string" && s.length > 0)) return null;
  if (typeof a.startedAt !== "number") return null;
  const age = now - a.startedAt;
  if (age < 0 || age > ATTEMPT_MAX_AGE_SECONDS * 1000) return null;
  return {
    state: a.state!,
    nonce: a.nonce!,
    verifier: a.verifier!,
    returnTo: safeReturnTo(a.returnTo),
    startedAt: a.startedAt,
  };
}
