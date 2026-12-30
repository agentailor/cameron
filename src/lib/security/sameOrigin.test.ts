import { describe, expect, it } from "vitest";
import { checkSameOrigin, needsSameOrigin } from "./sameOrigin";

const params = (q = "") => new URLSearchParams(q);
const headers = (h: Record<string, string>) => new Headers(h);
const APP = "https://cameron.example.com";

describe("needsSameOrigin", () => {
  it("covers every unsafe method", () => {
    for (const m of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "post"]) {
      expect(needsSameOrigin(m, "/api/tasks", params()), m).toBe(true);
    }
  });

  it("leaves reads alone", () => {
    expect(needsSameOrigin("GET", "/api/home", params())).toBe(false);
    expect(needsSameOrigin("HEAD", "/api/home", params())).toBe(false);
    expect(needsSameOrigin("GET", "/api/agent/stream", params("content=hi"))).toBe(false);
  });

  it("covers a stream GET that resumes the gate", () => {
    expect(needsSameOrigin("GET", "/api/agent/stream", params('decisions={"c":"allow"}'))).toBe(
      true,
    );
    expect(needsSameOrigin("GET", "/api/agent/stream", params("answers={}"))).toBe(true);
    expect(needsSameOrigin("GET", "/api/agent/stream", params("questions={}"))).toBe(true);
    expect(needsSameOrigin("GET", "/api/home", params("decisions=x"))).toBe(false);
  });
});

describe("checkSameOrigin", () => {
  it("trusts Sec-Fetch-Site: same-origin only", () => {
    expect(checkSameOrigin(headers({ "sec-fetch-site": "same-origin" }), APP).ok).toBe(true);
    for (const site of ["same-site", "cross-site", "none"]) {
      // Origin can't rescue a request the browser says came from elsewhere.
      expect(checkSameOrigin(headers({ "sec-fetch-site": site, origin: APP }), APP)).toEqual({
        ok: false,
        reason: "cross_site",
      });
    }
  });

  it("falls back to Origin when Sec-Fetch-Site is absent", () => {
    expect(checkSameOrigin(headers({ origin: APP }), APP).ok).toBe(true);
    expect(checkSameOrigin(headers({ origin: "https://evil.example" }), APP)).toEqual({
      ok: false,
      reason: "origin_mismatch",
    });
    expect(checkSameOrigin(headers({ origin: "null" }), APP).ok).toBe(false);
    expect(checkSameOrigin(headers({ origin: APP }), null).ok).toBe(false);
  });

  it("refuses a request with neither header", () => {
    expect(checkSameOrigin(headers({}), APP)).toEqual({ ok: false, reason: "no_origin" });
  });
});
