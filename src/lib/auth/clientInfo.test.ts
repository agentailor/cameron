import { describe, expect, it } from "vitest";
import { GLOBAL_RATE_KEY, clientIp, isLoopbackHost, rateKey, userAgent } from "./clientInfo";

const h = (init: Record<string, string>) => new Headers(init);

describe("clientIp", () => {
  it("ignores X-Forwarded-For unless a proxy is trusted", () => {
    expect(clientIp(h({ "x-forwarded-for": "203.0.113.9" }), false)).toBeNull();
  });

  it("takes the entry the trusted proxy appended, not the client's own", () => {
    expect(clientIp(h({ "x-forwarded-for": "1.1.1.1, 203.0.113.9" }), true)).toBe("203.0.113.9");
    expect(clientIp(h({ "x-forwarded-for": "2001:db8::1" }), true)).toBe("2001:db8::1");
  });

  it("refuses anything that isn't an address", () => {
    expect(clientIp(h({ "x-forwarded-for": "evil<script>" }), true)).toBeNull();
    expect(clientIp(h({}), true)).toBeNull();
  });
});

describe("rateKey", () => {
  it("falls back to one global bucket", () => {
    expect(rateKey(null)).toBe(GLOBAL_RATE_KEY);
    expect(rateKey("203.0.113.9")).toBe("203.0.113.9");
  });
});

describe("userAgent", () => {
  it("is null when absent", () => {
    expect(userAgent(h({}))).toBeNull();
    expect(userAgent(h({ "user-agent": "UA" }))).toBe("UA");
  });
});

describe("isLoopbackHost", () => {
  it("accepts this machine's names only", () => {
    for (const host of ["localhost:3100", "127.0.0.1:3100", "[::1]:3100", "app.localhost"]) {
      expect(isLoopbackHost(host)).toBe(true);
    }
    for (const host of ["evil.example:3100", "localhost.evil.example", "192.168.1.5:3100", null]) {
      expect(isLoopbackHost(host)).toBe(false);
    }
  });
});
