/** Domain type for a sign-in session, returned by `sessionRepository`. Never holds the token. */
export interface OwnerSession {
  id: string;
  ownerEmail: string;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  ip: string | null;
  userAgent: string | null;
}
