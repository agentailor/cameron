/**
 * A decision as it travels: `"allow"`, `"deny"`, or a denial with the owner's reason. Zero
 * imports: the approval card, the chat hook and the server's resolver all read it.
 * See docs/ARCHITECTURE.md#deny-with-a-reason.
 */

/** The longest reason, in characters after trimming. Longer is refused, never cut. */
export const MAX_DENY_REASON = 500;

export type ApprovalDecision = "allow" | "deny";

export type DecisionInput = ApprovalDecision | { decision: "deny"; reason: string };

export type ParsedDecision =
  | { ok: true; decision: ApprovalDecision; reason?: string }
  | { ok: false; error: "invalid" | "reason_on_allow" | "reason_too_long" };

/** Reads one wire decision. A blank reason is no reason. */
export function parseDecision(value: unknown): ParsedDecision {
  if (value === "allow" || value === "deny") return { ok: true, decision: value };
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "invalid" };
  }
  const { decision, reason, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0 || typeof reason !== "string") {
    return { ok: false, error: "invalid" };
  }
  if (decision === "allow") return { ok: false, error: "reason_on_allow" };
  if (decision !== "deny") return { ok: false, error: "invalid" };
  const trimmed = reason.trim();
  if (trimmed.length > MAX_DENY_REASON) return { ok: false, error: "reason_too_long" };
  return trimmed ? { ok: true, decision, reason: trimmed } : { ok: true, decision };
}

/** The plain decision, or undefined when the value isn't one. */
export function decisionOf(value: unknown): ApprovalDecision | undefined {
  const parsed = parseDecision(value);
  return parsed.ok ? parsed.decision : undefined;
}

/** What the client sends for one call: the object form only when there is a reason. */
export function toWireDecision(decision: ApprovalDecision, reason?: string): DecisionInput {
  const trimmed = reason?.trim();
  return decision === "deny" && trimmed ? { decision, reason: trimmed } : decision;
}
