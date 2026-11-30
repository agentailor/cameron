import { describe, expect, it } from "vitest";
import type { SenderAuth } from "./types";
import { senderVerdict } from "./verdict";

const OWNER = "owner@example.com";
const allPass: SenderAuth = { spf: "pass", dkim: "pass", dmarc: "pass" };

function verdict(from: string, auth: SenderAuth | null, authenticatesSender = true) {
  return senderVerdict({ from, owner: OWNER, auth, authenticatesSender });
}

describe("senderVerdict", () => {
  it("is owner for the owner's address with everything passing", () => {
    expect(verdict(`Owner <${OWNER}>`, allPass)).toBe("owner");
  });

  it("accepts DMARC pass alone, or aligned DKIM pass alone", () => {
    expect(verdict(OWNER, { spf: "fail", dkim: "neutral", dmarc: "pass" })).toBe("owner");
    expect(verdict(OWNER, { spf: "neutral", dkim: "pass", dmarc: "neutral" })).toBe("owner");
  });

  it("never trusts SPF alone: it checks the envelope sender, not From", () => {
    expect(verdict(OWNER, { spf: "pass", dkim: "neutral", dmarc: "neutral" })).toBe("unverified");
  });

  it("is unverified when DMARC fails, even with a DKIM pass", () => {
    expect(verdict(OWNER, { spf: "pass", dkim: "pass", dmarc: "fail" })).toBe("unverified");
  });

  it("is unverified with no verdict, or on a channel that can't authenticate", () => {
    expect(verdict(OWNER, null)).toBe("unverified");
    expect(verdict(OWNER, allPass, false)).toBe("unverified");
  });

  it("is stranger for any other address, however well authenticated", () => {
    expect(verdict("someone@example.com", allPass)).toBe("stranger");
    expect(verdict("owner@example.com.evil.io", allPass)).toBe("stranger");
    expect(verdict(`${OWNER}, other@example.com`, allPass)).toBe("stranger");
  });

  it("matches the owner's address regardless of case", () => {
    expect(verdict("OWNER@Example.com", allPass)).toBe("owner");
  });
});
