/** Who may sign in: an ID token's verified email, listed in CAMERON_OWNERS. docs/SIGN_IN.md. */

export type OwnerMatch =
  | { ok: true; email: string }
  | { ok: false; reason: "not_owner" | "email_unverified" };

/**
 * Verification is checked before the list, so the refusal reason never depends on whether an
 * unverified address happens to be an owner's.
 */
export function matchOwner(claims: Record<string, unknown>, owners: readonly string[]): OwnerMatch {
  if (claims.email_verified !== true) return { ok: false, reason: "email_unverified" };
  const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
  if (!email || !owners.includes(email)) return { ok: false, reason: "not_owner" };
  return { ok: true, email };
}

/** Whether an email is still listed: a session ends when its owner is removed from the list. */
export function isOwner(email: string, owners: readonly string[]): boolean {
  return owners.includes(email.trim().toLowerCase());
}
