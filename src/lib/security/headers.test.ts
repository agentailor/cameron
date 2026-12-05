import { describe, expect, it } from "vitest";
import { FIXED_SECURITY_HEADERS, contentSecurityPolicy, newNonce } from "./headers";

const directives = (csp: string) =>
  Object.fromEntries(
    csp.split("; ").map((d) => {
      const [name, ...values] = d.split(" ");
      return [name, values];
    }),
  );

describe("contentSecurityPolicy", () => {
  const base = { nonce: "abc", dev: false, https: true };

  it("allows scripts by nonce only, with no eval in production", () => {
    const d = directives(contentSecurityPolicy(base));
    expect(d["script-src"]).toEqual([
      "'self'",
      "'nonce-abc'",
      "'strict-dynamic'",
      "'wasm-unsafe-eval'",
    ]);
    expect(d["script-src"]).not.toContain("'unsafe-inline'");
    expect(d["default-src"]).toEqual(["'self'"]);
    expect(d["connect-src"]).toEqual(["'self'"]);
    expect(d["frame-ancestors"]).toEqual(["'none'"]);
    expect(d["object-src"]).toEqual(["'none'"]);
    expect(d["base-uri"]).toEqual(["'none'"]);
  });

  it("adds eval in development only", () => {
    expect(directives(contentSecurityPolicy({ ...base, dev: true }))["script-src"]).toContain(
      "'unsafe-eval'",
    );
  });

  it("upgrades insecure requests only on https", () => {
    expect(contentSecurityPolicy(base)).toContain("upgrade-insecure-requests");
    expect(contentSecurityPolicy({ ...base, https: false })).not.toContain(
      "upgrade-insecure-requests",
    );
  });

  it("lets the sign-in form reach the provider", () => {
    const d = directives(
      contentSecurityPolicy({ ...base, formTargets: ["https://id.example.com"] }),
    );
    expect(d["form-action"]).toEqual(["'self'", "https://id.example.com"]);
  });

  it("loosens styles and fonts for the API docs viewer only", () => {
    const docs = directives(contentSecurityPolicy({ ...base, apiDocs: true }));
    expect(docs["style-src"]).toContain("https://cdn.jsdelivr.net");
    expect(docs["script-src"]).not.toContain("https://cdn.jsdelivr.net");
    expect(directives(contentSecurityPolicy(base))["style-src"]).toEqual([
      "'self'",
      "'unsafe-inline'",
    ]);
  });
});

describe("fixed headers", () => {
  it("deny framing, sniffing, referrers and device access", () => {
    expect(FIXED_SECURITY_HEADERS).toMatchObject({
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
    });
    for (const feature of ["camera=()", "microphone=()", "geolocation=()"]) {
      expect(FIXED_SECURITY_HEADERS["Permissions-Policy"]).toContain(feature);
    }
  });
});

describe("newNonce", () => {
  it("is fresh and base64", () => {
    const a = newNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(newNonce()).not.toBe(a);
  });
});
