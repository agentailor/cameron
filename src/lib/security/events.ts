/**
 * The closed catalog of security log events: every kind and the one shape its `detail` may take.
 * Imports only zod, so the log's future Setup view can share it. What is recorded and what never
 * is: docs/SECURITY_LOG.md.
 */
import { z } from "zod";

/** Longer user agents are cut, not refused: a long one is not suspicious, just long. */
export const MAX_USER_AGENT_CHARS = 512;
/** Serialized `detail`, in UTF-8 bytes. Every schema below fits far under it. */
export const MAX_DETAIL_BYTES = 1024;
export const MAX_SESSION_ID_CHARS = 128;
/** An IPv6 address with a zone id fits; anything longer is not an address. */
export const MAX_IP_CHARS = 64;

const id = z.string().min(1).max(MAX_SESSION_ID_CHARS);
/** A short machine code, never free text: free text is where a token or an email ends up. */
const code = z
  .string()
  .max(64)
  .regex(/^[a-z0-9_.-]+$/i);

export const SIGN_IN_REFUSED_REASONS = [
  "not_owner",
  "email_unverified",
  "invalid_state",
  "invalid_token",
  "rate_limited",
] as const;

export const SECURITY_EVENT_DETAILS = {
  sign_in: z.strictObject({}),
  sign_in_refused: z.strictObject({ reason: z.enum(SIGN_IN_REFUSED_REASONS) }),
  sign_in_failed: z.strictObject({ error: code }),
  sign_out: z.strictObject({}),
  session_revoked: z.strictObject({ revokedSessionId: id }),
  sessions_revoked_all: z.strictObject({
    count: z.number().int().min(0),
    keptCurrent: z.boolean(),
  }),
  approval_decision: z
    .strictObject({
      tool: z
        .string()
        .min(1)
        .max(128)
        .regex(/^[A-Za-z0-9_-]+$/),
      decision: z.enum(["allow", "deny"]),
      /** The owner also chose "Always allow for this task": the tool is granted from now on. */
      alwaysAllow: z.literal(true).optional(),
      /** A denial with the owner's reason; the reason itself stays out of the log. */
      withReason: z.literal(true).optional(),
      threadId: id.optional(),
      runId: id.optional(),
    })
    .refine((d) => d.threadId !== undefined || d.runId !== undefined, {
      message: "threadId or runId is required",
    }),
} as const;

export type SecurityEventKind = keyof typeof SECURITY_EVENT_DETAILS;
export type SecurityEventDetail<K extends SecurityEventKind> = z.infer<
  (typeof SECURITY_EVENT_DETAILS)[K]
>;

export const SECURITY_EVENT_KINDS = Object.keys(SECURITY_EVENT_DETAILS) as SecurityEventKind[];

export function isSecurityEventKind(kind: string): kind is SecurityEventKind {
  return Object.hasOwn(SECURITY_EVENT_DETAILS, kind);
}

/** What a caller records. `ip` and `userAgent` come from the request, never from its body. */
export type SecurityEventInput = {
  [K in SecurityEventKind]: {
    kind: K;
    detail: SecurityEventDetail<K>;
    sessionId?: string | null;
    ip?: string | null;
    userAgent?: string | null;
  };
}[SecurityEventKind];

/** An event checked against the catalog, ready to insert. */
export interface CheckedSecurityEvent {
  kind: SecurityEventKind;
  detail: Record<string, unknown>;
  sessionId: string | null;
  ip: string | null;
  userAgent: string | null;
}

export type SecurityEventRefusal =
  | "unknown_kind"
  | "invalid_detail"
  | "detail_too_large"
  | "invalid_session_id"
  | "invalid_ip";

export type CheckSecurityEventResult =
  | { ok: true; event: CheckedSecurityEvent }
  | { ok: false; reason: SecurityEventRefusal; message: string };

/** Validates an event before it reaches the database; `unknown` because callers can be untyped. */
export function checkSecurityEvent(input: unknown): CheckSecurityEventResult {
  const raw = (input ?? {}) as Record<string, unknown>;
  const kind = typeof raw.kind === "string" ? raw.kind : "";
  if (!isSecurityEventKind(kind)) {
    return { ok: false, reason: "unknown_kind", message: `Unknown security event kind "${kind}".` };
  }

  const parsed = SECURITY_EVENT_DETAILS[kind].safeParse(raw.detail ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      reason: "invalid_detail",
      message: `Invalid detail for ${kind}: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
    };
  }
  const detail = parsed.data as Record<string, unknown>;
  const bytes = new TextEncoder().encode(JSON.stringify(detail)).length;
  if (bytes > MAX_DETAIL_BYTES) {
    return {
      ok: false,
      reason: "detail_too_large",
      message: `Detail for ${kind} is ${bytes} bytes; the limit is ${MAX_DETAIL_BYTES}.`,
    };
  }

  const sessionId = optionalString(raw.sessionId);
  if (sessionId === undefined || (sessionId !== null && sessionId.length > MAX_SESSION_ID_CHARS)) {
    return { ok: false, reason: "invalid_session_id", message: "Invalid session id." };
  }
  const ip = optionalString(raw.ip);
  if (ip === undefined || (ip !== null && ip.length > MAX_IP_CHARS)) {
    return { ok: false, reason: "invalid_ip", message: "Invalid IP address." };
  }
  const userAgent = optionalString(raw.userAgent) ?? null;

  return {
    ok: true,
    event: {
      kind,
      detail,
      sessionId,
      ip,
      userAgent: userAgent === null ? null : userAgent.slice(0, MAX_USER_AGENT_CHARS),
    },
  };
}

/** null for absent or empty; undefined for a value that isn't a string. */
function optionalString(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  return typeof value === "string" ? value : undefined;
}
