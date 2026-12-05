import { describe, expect, it } from "vitest";
import {
  checkSecurityEvent,
  MAX_DETAIL_BYTES,
  MAX_IP_CHARS,
  MAX_SESSION_ID_CHARS,
  MAX_USER_AGENT_CHARS,
  SECURITY_EVENT_KINDS,
  type SecurityEventInput,
} from "./events";

const VALID: { [K in SecurityEventInput["kind"]]: Extract<SecurityEventInput, { kind: K }> } = {
  sign_in: { kind: "sign_in", detail: {}, sessionId: "s-1", ip: "203.0.113.7", userAgent: "UA" },
  sign_in_refused: { kind: "sign_in_refused", detail: { reason: "not_owner" } },
  sign_in_failed: { kind: "sign_in_failed", detail: { error: "token_exchange.timeout" } },
  sign_out: { kind: "sign_out", detail: {}, sessionId: "s-1" },
  session_revoked: {
    kind: "session_revoked",
    detail: { revokedSessionId: "s-2" },
    sessionId: "s-1",
  },
  sessions_revoked_all: {
    kind: "sessions_revoked_all",
    detail: { count: 3, keptCurrent: true },
    sessionId: "s-1",
  },
  approval_decision: {
    kind: "approval_decision",
    detail: { tool: "log_expense", decision: "allow", threadId: "t-1" },
    sessionId: "s-1",
  },
};

describe("checkSecurityEvent", () => {
  it("has a valid example for every kind in the catalog", () => {
    expect(Object.keys(VALID).sort()).toEqual([...SECURITY_EVENT_KINDS].sort());
  });

  it.each(Object.values(VALID))("accepts a valid $kind", (event) => {
    const result = checkSecurityEvent(event);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.event.detail).toEqual(event.detail);
  });

  it("refuses an unknown kind, including inherited property names", () => {
    for (const kind of ["password_changed", "toString", "", undefined]) {
      expect(checkSecurityEvent({ kind, detail: {} })).toMatchObject({
        ok: false,
        reason: "unknown_kind",
      });
    }
  });

  it("refuses a key the kind's schema doesn't list, so nothing extra rides along", () => {
    const result = checkSecurityEvent({
      kind: "approval_decision",
      detail: { tool: "log_expense", decision: "allow", threadId: "t-1", args: { amount: 42 } },
    });
    expect(result).toMatchObject({ ok: false, reason: "invalid_detail" });
  });

  it("refuses detail that doesn't match the kind", () => {
    const bad: unknown[] = [
      { kind: "sign_in_refused", detail: { reason: "because" } },
      { kind: "sign_in_refused", detail: {} },
      { kind: "sign_in_failed", detail: { error: "Bearer eyJ abc" } },
      { kind: "sign_in_failed", detail: { error: "x".repeat(65) } },
      { kind: "sessions_revoked_all", detail: { count: -1, keptCurrent: true } },
      { kind: "approval_decision", detail: { tool: "log_expense", decision: "maybe", runId: "r" } },
      { kind: "approval_decision", detail: { tool: "log expense", decision: "deny", runId: "r" } },
      // The flag only: the reason's text never fits the catalog.
      {
        kind: "approval_decision",
        detail: { tool: "log_expense", decision: "deny", withReason: "Groceries", runId: "r" },
      },
      {
        kind: "approval_decision",
        detail: { tool: "log_expense", decision: "deny", reason: "Groceries", runId: "r" },
      },
      { kind: "sign_out", detail: { email: "owner@example.com" } },
    ];
    for (const event of bad) {
      expect(checkSecurityEvent(event), JSON.stringify(event)).toMatchObject({
        ok: false,
        reason: "invalid_detail",
      });
    }
  });

  it("requires a thread or a run for an approval decision", () => {
    expect(
      checkSecurityEvent({ kind: "approval_decision", detail: { tool: "t", decision: "deny" } }),
    ).toMatchObject({ ok: false, reason: "invalid_detail" });
    expect(
      checkSecurityEvent({
        kind: "approval_decision",
        detail: { tool: "t", decision: "deny", runId: "r-1" },
      }).ok,
    ).toBe(true);
  });

  it("marks an always-allow with true, and nothing else", () => {
    const detail = { tool: "log_expense", decision: "allow", runId: "r-1" };
    expect(
      checkSecurityEvent({ kind: "approval_decision", detail: { ...detail, alwaysAllow: true } })
        .ok,
    ).toBe(true);
    expect(
      checkSecurityEvent({ kind: "approval_decision", detail: { ...detail, alwaysAllow: false } })
        .ok,
    ).toBe(false);
  });

  it("caps serialized detail size", () => {
    // Every schema is far under the cap; this stands in for one that grows.
    expect(MAX_DETAIL_BYTES).toBeLessThanOrEqual(1024);
    const longest = JSON.stringify({
      tool: "x".repeat(128),
      decision: "allow",
      threadId: "t".repeat(MAX_SESSION_ID_CHARS),
      runId: "r".repeat(MAX_SESSION_ID_CHARS),
    });
    expect(new TextEncoder().encode(longest).length).toBeLessThan(MAX_DETAIL_BYTES);
  });

  it("cuts a long user agent instead of refusing the event", () => {
    const result = checkSecurityEvent({ ...VALID.sign_in, userAgent: "A".repeat(5000) });
    expect(result.ok && result.event.userAgent?.length).toBe(MAX_USER_AGENT_CHARS);
  });

  it("refuses an oversized session id or IP", () => {
    expect(
      checkSecurityEvent({ ...VALID.sign_out, sessionId: "s".repeat(MAX_SESSION_ID_CHARS + 1) }),
    ).toMatchObject({ ok: false, reason: "invalid_session_id" });
    expect(
      checkSecurityEvent({ ...VALID.sign_out, ip: "1".repeat(MAX_IP_CHARS + 1) }),
    ).toMatchObject({ ok: false, reason: "invalid_ip" });
  });

  it("stores absent request fields as null", () => {
    const result = checkSecurityEvent({ kind: "sign_out", detail: {}, userAgent: "" });
    expect(result).toEqual({
      ok: true,
      event: { kind: "sign_out", detail: {}, sessionId: null, ip: null, userAgent: null },
    });
  });
});
