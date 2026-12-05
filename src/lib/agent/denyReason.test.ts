import { describe, expect, it } from "vitest";
import { MAX_DENY_REASON, decisionOf, parseDecision, toWireDecision } from "./denyReason";

describe("parseDecision", () => {
  it("reads the plain strings as before", () => {
    expect(parseDecision("allow")).toEqual({ ok: true, decision: "allow" });
    expect(parseDecision("deny")).toEqual({ ok: true, decision: "deny" });
  });

  it("reads a denial with a reason, trimmed", () => {
    expect(parseDecision({ decision: "deny", reason: "  It's Groceries \n" })).toEqual({
      ok: true,
      decision: "deny",
      reason: "It's Groceries",
    });
  });

  it("treats a blank reason as no reason", () => {
    expect(parseDecision({ decision: "deny", reason: " \n\t " })).toEqual({
      ok: true,
      decision: "deny",
    });
  });

  it("refuses a reason on an approval", () => {
    expect(parseDecision({ decision: "allow", reason: "fine" })).toEqual({
      ok: false,
      error: "reason_on_allow",
    });
  });

  it("refuses an over-long reason rather than cutting it", () => {
    const exact = "x".repeat(MAX_DENY_REASON);
    expect(parseDecision({ decision: "deny", reason: `  ${exact}  ` })).toMatchObject({ ok: true });
    expect(parseDecision({ decision: "deny", reason: `${exact}y` })).toEqual({
      ok: false,
      error: "reason_too_long",
    });
  });

  it("refuses anything else", () => {
    for (const value of [
      "maybe",
      undefined,
      null,
      42,
      ["deny"],
      { decision: "deny" },
      { decision: "deny", reason: 5 },
      { decision: "maybe", reason: "x" },
      { decision: "deny", reason: "x", extra: true },
    ]) {
      expect(parseDecision(value), JSON.stringify(value)).toEqual({ ok: false, error: "invalid" });
    }
  });

  it("decisionOf is the plain decision, or undefined", () => {
    expect(decisionOf({ decision: "deny", reason: "x" })).toBe("deny");
    expect(decisionOf({ decision: "allow", reason: "x" })).toBeUndefined();
  });
});

describe("toWireDecision", () => {
  it("sends the object form only for a denial with a reason", () => {
    expect(toWireDecision("allow")).toBe("allow");
    expect(toWireDecision("allow", "ignored")).toBe("allow");
    expect(toWireDecision("deny")).toBe("deny");
    expect(toWireDecision("deny", "   ")).toBe("deny");
    expect(toWireDecision("deny", " Groceries ")).toEqual({
      decision: "deny",
      reason: "Groceries",
    });
  });
});
