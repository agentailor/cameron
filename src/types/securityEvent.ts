/**
 * Domain type for a security log row, returned by `securityEventRepository` so callers never
 * depend on Drizzle row types. `kind` is a string: a row outlives catalog changes.
 */
export interface SecurityEvent {
  id: string;
  occurredAt: Date;
  kind: string;
  sessionId: string | null;
  ip: string | null;
  userAgent: string | null;
  detail: Record<string, unknown>;
}

/** Position in the log, newest first: the last row returned. `occurredAt` is ISO. */
export interface SecurityEventCursor {
  occurredAt: string;
  id: string;
}

export interface SecurityEventPage {
  rows: SecurityEvent[];
  /** null when this page is the last one. */
  nextCursor: SecurityEventCursor | null;
}
