import { describe, expect, it } from "vitest";
import type { SenderAuth } from "./types";
import { senderVerdict } from "./verdict";

const OWNER = "owner@example.com";
const OTHER_OWNED = "invoices@example.org";
const allPass: SenderAuth = { spf: "pass", dkim: "pass", dmarc: "pass" };

function verdict(from: string, auth: SenderAuth | null, authenticatesSender = true) {
  return senderVerdict({ from, owners: [OWNER, OTHER_OWNED], auth, authenticatesSender });
}

describe("senderVerdict", () => {
  it("is owner for the owner's address with everything passing", () => {
    expect(verdict(`Owner <${OWNER}>`, allPass)).toBe("owner");
  });

  it("needs DMARC pass, whatever SPF and DKIM say", () => {
    expect(verdict(OWNER, { spf: "fail", dkim: "neutral", dmarc: "pass" })).toBe("owner");
  });

  it("never trusts DKIM or SPF alone: neither ties the domain to From", () => {
    expect(verdict(OWNER, { spf: "neutral", dkim: "pass", dmarc: "neutral" })).toBe("unverified");
    expect(verdict(OWNER, { spf: "pass", dkim: "neutral", dmarc: "unknown" })).toBe("unverified");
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

  it("accepts any of the owner's addresses, each checked on its own", () => {
    expect(verdict(`Invoices <${OTHER_OWNED}>`, allPass)).toBe("owner");
    expect(verdict(OTHER_OWNED, { spf: "pass", dkim: "pass", dmarc: "fail" })).toBe("unverified");
    expect(verdict(`${OWNER}, ${OTHER_OWNED}`, allPass)).toBe("stranger");
  });

  it("matches the owner's address regardless of case", () => {
    expect(verdict("OWNER@Example.com", allPass)).toBe("owner");
  });
});
