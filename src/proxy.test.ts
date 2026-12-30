import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { config, proxy } from "./proxy";

const TOKEN = "a".repeat(43);
const SIGN_IN = {
  CAMERON_OIDC_ISSUER: "https://id.example.com",
  CAMERON_OIDC_CLIENT_ID: "cameron",
  CAMERON_OIDC_CLIENT_SECRET: "secret",
  CAMERON_OWNERS: "owner@example.com",
  CAMERON_APP_URL: "https://cameron.example.com",
};

function request(path: string, cookie?: string) {
  return new NextRequest(new URL(path, "https://cameron.example.com"), {
    headers: cookie ? { cookie } : {},
  });
}

function withEnv(env: Record<string, string>) {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
}

afterEach(() => vi.unstubAllEnvs());

describe("proxy", () => {
  it("answers /api with 401 JSON without a session cookie", async () => {
    withEnv({ ...SIGN_IN, NODE_ENV: "production" });
    const res = proxy(request("/api/agent/threads"));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: "unauthorized",
      message: "Sign in to Cameron first.",
    });
  });

  it("sends a page to /sign-in, remembering where it was going", () => {
    withEnv({ ...SIGN_IN, NODE_ENV: "production" });
    const res = proxy(request("/tasks/runs/7?x=1"));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location")!);
    expect(location.origin).toBe("https://cameron.example.com");
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("next")).toBe("/tasks/runs/7?x=1");
  });

  it("passes a well-formed session cookie through, without judging it", () => {
    withEnv({ ...SIGN_IN, NODE_ENV: "production" });
    expect(
      proxy(request("/api/home", `__Host-cameron_session=${TOKEN}`)).headers.get(
        "x-middleware-next",
      ),
    ).toBe("1");
    expect(proxy(request("/", `cameron_session=${TOKEN}`)).headers.get("x-middleware-next")).toBe(
      "1",
    );
  });

  it("refuses a malformed cookie", () => {
    withEnv({ ...SIGN_IN, NODE_ENV: "production" });
    expect(proxy(request("/api/home", "__Host-cameron_session=short")).status).toBe(401);
  });

  it("leaves the open paths open", () => {
    withEnv({ ...SIGN_IN, NODE_ENV: "production" });
    for (const path of [
      "/sign-in",
      "/api/health",
      "/api/mcp/oauth/callback?state=x",
      "/api/auth/callback",
    ]) {
      expect(proxy(request(path)).headers.get("x-middleware-next")).toBe("1");
    }
  });

  it("protects the docs, the spec, files and the run resume", () => {
    withEnv({ ...SIGN_IN, NODE_ENV: "production" });
    expect(proxy(request("/api-docs")).status).toBe(307);
    for (const path of [
      "/api/openapi",
      "/api/files/x.png",
      "/api/tasks/runs/1/resume",
      "/api/agent/stream",
    ]) {
      expect(proxy(request(path)).status).toBe(401);
    }
  });

  it("fails closed when sign-in isn't configured outside development", () => {
    withEnv({ NODE_ENV: "production" });
    expect(proxy(request("/api/home")).status).toBe(401);
  });

  it("lets development without sign-in through, for requireOwner to check the host", () => {
    withEnv({ NODE_ENV: "development" });
    expect(proxy(request("/api/home")).headers.get("x-middleware-next")).toBe("1");
  });
});

function send(
  path: string,
  init: { method?: string; headers?: Record<string, string> } = {},
  base = "https://cameron.example.com",
) {
  return new NextRequest(new URL(path, base), init);
}

const SESSION = `__Host-cameron_session=${TOKEN}`;

describe("proxy: same-origin /api", () => {
  it("refuses a cross-site POST before the session is looked at", async () => {
    withEnv({ ...SIGN_IN, NODE_ENV: "production" });
    const res = proxy(
      send("/api/tasks", {
        method: "POST",
        headers: { cookie: SESSION, "sec-fetch-site": "cross-site" },
      }),
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "cross_origin" });
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });

  it("refuses an unsafe request with neither Sec-Fetch-Site nor Origin", () => {
    withEnv({ ...SIGN_IN, NODE_ENV: "production" });
    expect(
      proxy(send("/api/memories?id=1", { method: "DELETE", headers: { cookie: SESSION } })).status,
    ).toBe(403);
  });

  it("passes same-origin requests, and Origin alone when it is the app's", () => {
    withEnv({ ...SIGN_IN, NODE_ENV: "production" });
    const ok = (headers: Record<string, string>) =>
      proxy(
        send("/api/tasks", { method: "POST", headers: { cookie: SESSION, ...headers } }),
      ).headers.get("x-middleware-next");
    expect(ok({ "sec-fetch-site": "same-origin" })).toBe("1");
    expect(ok({ origin: "https://cameron.example.com" })).toBe("1");
    expect(ok({ origin: "https://evil.example" })).toBeNull();
  });

  it("refuses a cross-site stream GET that resumes the gate, not a plain one", () => {
    withEnv({ ...SIGN_IN, NODE_ENV: "production" });
    const stream = (q: string) =>
      proxy(
        send(`/api/agent/stream?${q}`, {
          headers: { cookie: SESSION, "sec-fetch-site": "cross-site" },
        }),
      );
    expect(stream("decisions=%7B%7D&threadId=t").status).toBe(403);
    expect(stream("answers=%7B%7D&threadId=t").status).toBe(403);
    expect(stream("questions=%7B%7D&threadId=t").status).toBe(403);
    expect(stream("content=hi&threadId=t").headers.get("x-middleware-next")).toBe("1");
  });

  it("covers the open paths too: the sign-in form posts from Cameron's own page", () => {
    withEnv({ ...SIGN_IN, NODE_ENV: "production" });
    const signIn = (site: string) =>
      proxy(send("/api/auth/sign-in", { method: "POST", headers: { "sec-fetch-site": site } }));
    expect(signIn("same-origin").headers.get("x-middleware-next")).toBe("1");
    expect(signIn("cross-site").status).toBe(403);
    // The provider's redirect back is a GET.
    expect(
      proxy(
        send("/api/auth/callback?code=x", { headers: { "sec-fetch-site": "cross-site" } }),
      ).headers.get("x-middleware-next"),
    ).toBe("1");
  });

  it("keeps development working on localhost and 127.0.0.1", () => {
    withEnv({ NODE_ENV: "development" });
    for (const base of ["http://localhost:3100", "http://127.0.0.1:3100"]) {
      const res = proxy(
        send("/api/tasks", { method: "POST", headers: { "sec-fetch-site": "same-origin" } }, base),
      );
      expect(res.headers.get("x-middleware-next"), base).toBe("1");
    }
    // A page on another site reaching the dev server is still refused.
    expect(
      proxy(
        send(
          "/api/tasks",
          { method: "POST", headers: { "sec-fetch-site": "cross-site" } },
          "http://localhost:3100",
        ),
      ).status,
    ).toBe(403);
  });
});

describe("proxy: security headers", () => {
  it("sets a fresh nonce on the response and on the request Next renders", () => {
    withEnv({ ...SIGN_IN, NODE_ENV: "production" });
    const res = proxy(send("/", { headers: { cookie: SESSION } }));
    const csp = res.headers.get("content-security-policy")!;
    const nonce = /'nonce-([^']+)'/.exec(csp)![1];
    expect(res.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
    expect(res.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
    const again = proxy(send("/", { headers: { cookie: SESSION } }));
    expect(again.headers.get("content-security-policy")).not.toBe(csp);
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(csp).toContain("form-action 'self' https://id.example.com");
  });

  it("sends HSTS only when the app URL is https", () => {
    withEnv({ ...SIGN_IN, NODE_ENV: "production" });
    expect(proxy(send("/sign-in")).headers.get("strict-transport-security")).toMatch(/max-age=/);
    withEnv({ CAMERON_APP_URL: "http://localhost:3100" });
    expect(proxy(send("/sign-in")).headers.get("strict-transport-security")).toBeNull();
  });

  it("sandboxes stored files (uploads, server icons) instead of the page policy", () => {
    withEnv({ ...SIGN_IN, NODE_ENV: "production" });
    for (const path of [`/api/files/${UPLOAD}.png`, "/api/mcp-servers/s1/icon"]) {
      const csp = proxy(send(path, { headers: { cookie: SESSION } })).headers.get(
        "content-security-policy",
      );
      expect(csp, path).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
    }
    const page = proxy(send("/api/mcp-servers", { headers: { cookie: SESSION } }));
    expect(page.headers.get("content-security-policy")).toContain("'nonce-");
  });

  it("puts the headers on its own refusals and redirects", () => {
    withEnv({ ...SIGN_IN, NODE_ENV: "production" });
    for (const res of [proxy(send("/api/home")), proxy(send("/tasks"))]) {
      expect(res.headers.get("content-security-policy")).toBeTruthy();
      expect(res.headers.get("x-frame-options")).toBe("DENY");
    }
  });
});

// Next's own matcher compiler, so the pattern is checked the way the built app reads it.
const runsOn = (url: string) => unstable_doesMiddlewareMatch({ config, url });
const UPLOAD = "3f2b9c1e-8a4d-4f6e-9b2a-1c3d5e7f9a0b";

describe("proxy matcher", () => {
  it("runs on uploaded files, whatever their extension", () => {
    for (const ext of ["png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "pdf"]) {
      expect(runsOn(`/api/files/${UPLOAD}.${ext}`), ext).toBe(true);
    }
  });

  it("answers an uploaded file without a session with 401", async () => {
    vi.stubEnv("NODE_ENV", "production");
    for (const [k, v] of Object.entries(SIGN_IN)) vi.stubEnv(k, v);
    for (const ext of ["png", "pdf"]) {
      const res = proxy(request(`/api/files/${UPLOAD}.${ext}`));
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ error: "unauthorized" });
    }
  });

  it("runs on pages and the API", () => {
    for (const url of ["/", "/tasks", "/api/home", "/api-docs", "/sign-in"]) {
      expect(runsOn(url), url).toBe(true);
    }
  });

  it("skips build assets and public files", () => {
    for (const url of [
      "/_next/static/chunks/app.js",
      "/_next/image?url=%2Fx.png&w=64&q=75",
      "/favicon.ico",
      "/google.svg",
      "/images/logo.png",
    ]) {
      expect(runsOn(url), url).toBe(false);
    }
  });
});
