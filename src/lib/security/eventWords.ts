/**
 * Security log rows in plain words, for Settings → Security. Pure. Every catalog kind has words
 * (`eventWords.test.ts` fails for a kind without); a row of a kind since removed is shown as is.
 */
import { deviceLabel } from "./deviceLabel";
import { SIGN_IN_REFUSED_REASONS, isSecurityEventKind, type SecurityEventKind } from "./events";

export interface EventSource {
  kind: string;
  detail: Record<string, unknown>;
  ip: string | null;
  userAgent: string | null;
}

export type EventTone = "normal" | "bad";

const REFUSED_REASONS: Record<(typeof SIGN_IN_REFUSED_REASONS)[number], string> = {
  not_owner: "not an owner",
  email_unverified: "email not verified",
  invalid_state: "the sign-in attempt didn't match",
  invalid_token: "the identity token was invalid",
  rate_limited: "too many attempts",
};

type Words = (detail: Record<string, unknown>) => { text: string; tone?: EventTone };

const str = (value: unknown, fallback: string): string =>
  typeof value === "string" && value ? value : fallback;

export const EVENT_WORDS: Record<SecurityEventKind, Words> = {
  sign_in: () => ({ text: "Signed in" }),
  sign_in_refused: (d) => ({
    text: `Sign-in refused: ${REFUSED_REASONS[d.reason as keyof typeof REFUSED_REASONS] ?? "refused"}`,
    tone: "bad",
  }),
  sign_in_failed: () => ({ text: "Sign-in failed", tone: "bad" }),
  sign_out: () => ({ text: "Signed out" }),
  session_revoked: () => ({ text: "Signed out another session" }),
  sessions_revoked_all: (d) => ({
    text: d.keptCurrent === true ? "Signed out every other session" : "Signed out every session",
  }),
  approval_decision: (d) => {
    const tool = str(d.tool, "a tool");
    if (d.decision === "deny") {
      return { text: `Denied ${tool}${d.withReason === true ? " (with a reason)" : ""}` };
    }
    return {
      text: `Approved ${tool}${d.alwaysAllow === true ? " (always allow for the task)" : ""}`,
    };
  },
};

export function describeEvent(event: EventSource): { text: string; tone: EventTone } {
  if (!isSecurityEventKind(event.kind)) return { text: event.kind, tone: "normal" };
  const { text, tone } = EVENT_WORDS[event.kind](event.detail ?? {});
  return { text, tone: tone ?? "normal" };
}

/** Where it came from: the device label of the user agent, else the address, else a dash. */
export function eventFrom(event: Pick<EventSource, "ip" | "userAgent">): string {
  if (event.userAgent) return deviceLabel(event.userAgent);
  return event.ip ?? "—";
}

export interface LogRow {
  id: string;
  kind: string;
  occurredAt: string;
  text: string;
  tone: EventTone;
  from: string;
}

/** A log row as the client gets it. */
export function toLogRow(event: EventSource & { id: string; occurredAt: Date }): LogRow {
  const { text, tone } = describeEvent(event);
  return {
    id: event.id,
    kind: event.kind,
    occurredAt: event.occurredAt.toISOString(),
    text,
    tone,
    from: eventFrom(event),
  };
}

/** Consecutive identical approvals fold into one row ("Approved log_expense �2"), shown at the newest. */
export function groupRows(rows: readonly LogRow[]): (LogRow & { count: number })[] {
  const out: (LogRow & { count: number })[] = [];
  for (const row of rows) {
    const last = out[out.length - 1];
    if (
      last &&
      row.kind === "approval_decision" &&
      last.kind === row.kind &&
      last.text === row.text &&
      last.from === row.from
    ) {
      last.count += 1;
    } else {
      out.push({ ...row, count: 1 });
    }
  }
  return out;
}
