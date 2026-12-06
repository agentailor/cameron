import { describe, expect, it } from "vitest";
import { SECURITY_EVENT_KINDS, SIGN_IN_REFUSED_REASONS } from "./events";
import { EVENT_WORDS, describeEvent, eventFrom, groupRows, type LogRow } from "./eventWords";

const event = (kind: string, detail: Record<string, unknown> = {}) => ({
  kind,
  detail,
  ip: null,
  userAgent: null,
});

describe("describeEvent", () => {
  it("has words for every kind in the catalog", () => {
    expect(Object.keys(EVENT_WORDS).sort()).toEqual([...SECURITY_EVENT_KINDS].sort());
  });

  it("words each kind", () => {
    const text = (kind: string, detail?: Record<string, unknown>) =>
      describeEvent(event(kind, detail)).text;
    expect(text("sign_in")).toBe("Signed in");
    expect(text("sign_out")).toBe("Signed out");
    expect(text("sign_in_refused", { reason: "not_owner" })).toBe("Sign-in refused: not an owner");
    expect(text("sign_in_failed", { error: "x" })).toBe("Sign-in failed");
    expect(text("session_revoked", { revokedSessionId: "s" })).toBe("Signed out another session");
    expect(text("sessions_revoked_all", { count: 3, keptCurrent: false })).toBe(
      "Signed out every session",
    );
    expect(text("sessions_revoked_all", { count: 2, keptCurrent: true })).toBe(
      "Signed out every other session",
    );
    expect(text("approval_decision", { tool: "log_expense", decision: "allow" })).toBe(
      "Approved log_expense",
    );
    expect(
      text("approval_decision", { tool: "delete_transaction", decision: "deny", withReason: true }),
    ).toBe("Denied delete_transaction (with a reason)");
  });

  it("words every refusal reason", () => {
    for (const reason of SIGN_IN_REFUSED_REASONS) {
      expect(describeEvent(event("sign_in_refused", { reason })).text).not.toMatch(/: refused$/);
    }
  });

  it("marks refusals and failures, not approvals or denials", () => {
    expect(describeEvent(event("sign_in_refused", { reason: "rate_limited" })).tone).toBe("bad");
    expect(describeEvent(event("sign_in_failed")).tone).toBe("bad");
    expect(describeEvent(event("approval_decision", { tool: "t", decision: "deny" })).tone).toBe(
      "normal",
    );
  });

  it("shows an unknown kind as it is", () => {
    expect(describeEvent(event("retired_kind"))).toEqual({ text: "retired_kind", tone: "normal" });
  });
});

describe("eventFrom", () => {
  it("prefers the device, then the address", () => {
    const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0";
    expect(eventFrom({ ip: "203.0.113.4", userAgent: ua })).toBe("Firefox on Windows");
    expect(eventFrom({ ip: "203.0.113.4", userAgent: null })).toBe("203.0.113.4");
    expect(eventFrom({ ip: null, userAgent: null })).toBe("—");
  });
});

describe("groupRows", () => {
  const row = (id: string, kind: string, text: string): LogRow => ({
    id,
    kind,
    occurredAt: "2026-12-01T10:00:00.000Z",
    text,
    tone: "normal",
    from: "Firefox on Windows",
  });

  it("folds consecutive identical approvals only", () => {
    const grouped = groupRows([
      row("1", "approval_decision", "Approved log_expense"),
      row("2", "approval_decision", "Approved log_expense"),
      row("3", "approval_decision", "Approved set_config"),
      row("4", "approval_decision", "Approved log_expense"),
      row("5", "sign_in", "Signed in"),
      row("6", "sign_in", "Signed in"),
    ]);
    expect(grouped.map((r) => [r.id, r.count])).toEqual([
      ["1", 2],
      ["3", 1],
      ["4", 1],
      ["5", 1],
      ["6", 1],
    ]);
  });
});
