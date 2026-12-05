import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "./proxy";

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
      "/api/oauth/callback?state=x",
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
