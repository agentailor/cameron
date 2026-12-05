import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAppUrl, oauthCallbackUrl, parseAppUrl, readAppUrl } from "./app-url";

const WARNED = Symbol.for("cameron.appUrl.warned");

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  delete (globalThis as { [WARNED]?: unknown })[WARNED];
  vi.stubEnv("CAMERON_APP_URL", "");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  vi.stubEnv("PORT", "");
  vi.stubEnv("NODE_ENV", "production");
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  warn.mockRestore();
});

describe("getAppUrl", () => {
  it("reads CAMERON_APP_URL, without a trailing slash", () => {
    vi.stubEnv("CAMERON_APP_URL", "https://cameron.example.com/");
    expect(getAppUrl()).toBe("https://cameron.example.com");
    expect(oauthCallbackUrl()).toBe("https://cameron.example.com/api/mcp/oauth/callback");
    expect(warn).not.toHaveBeenCalled();
  });

  it("reads it on every call, not once", () => {
    vi.stubEnv("CAMERON_APP_URL", "https://one.example.com");
    expect(getAppUrl()).toBe("https://one.example.com");
    vi.stubEnv("CAMERON_APP_URL", "https://two.example.com");
    expect(getAppUrl()).toBe("https://two.example.com");
  });

  it("prefers CAMERON_APP_URL over the old name, with no warning", () => {
    vi.stubEnv("CAMERON_APP_URL", "https://new.example.com");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://old.example.com");
    expect(getAppUrl()).toBe("https://new.example.com");
    expect(warn).not.toHaveBeenCalled();
  });

  it("falls back to NEXT_PUBLIC_APP_URL and warns once, naming the new variable", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://old.example.com/");
    expect(getAppUrl()).toBe("https://old.example.com");
    expect(getAppUrl()).toBe("https://old.example.com");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("NEXT_PUBLIC_APP_URL is deprecated");
    expect(warn.mock.calls[0][0]).toContain("CAMERON_APP_URL");
  });

  it("names the old variable when its value is invalid", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "cameron.example.com");
    expect(() => getAppUrl()).toThrow(/^NEXT_PUBLIC_APP_URL must be/);
  });

  it("falls back to localhost on the dev port in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(getAppUrl()).toBe("http://localhost:3100");
    vi.stubEnv("PORT", "4000");
    expect(getAppUrl()).toBe("http://localhost:4000");
  });

  it("throws in production when unset, naming the variable", () => {
    expect(() => getAppUrl()).toThrow(/CAMERON_APP_URL is required in production/);
    expect(() => oauthCallbackUrl()).toThrow(/CAMERON_APP_URL/);
  });

  it("warns once, without refusing, on plain http to a non-local host in production", () => {
    vi.stubEnv("CAMERON_APP_URL", "http://cameron.example.com");
    expect(getAppUrl()).toBe("http://cameron.example.com");
    getAppUrl();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("Use https");
  });

  it.each([
    "http://localhost:3100",
    "http://127.0.0.1:3100",
    "http://[::1]:3100",
    "http://cameron.localhost",
  ])("doesn't warn on http to a loopback host: %s", (value) => {
    vi.stubEnv("CAMERON_APP_URL", value);
    getAppUrl();
    expect(warn).not.toHaveBeenCalled();
  });

  it("doesn't warn on http outside production", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("CAMERON_APP_URL", "http://cameron.lan");
    getAppUrl();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("parseAppUrl", () => {
  it.each([
    ["https://cameron.example.com", "https://cameron.example.com"],
    ["https://cameron.example.com/", "https://cameron.example.com"],
    ["  https://cameron.example.com  ", "https://cameron.example.com"],
    ["http://localhost:3100", "http://localhost:3100"],
    ["https://Cameron.Example.com:8443/", "https://cameron.example.com:8443"],
  ])("accepts %s", (raw, expected) => {
    expect(parseAppUrl(raw)).toBe(expected);
  });

  it.each([
    ["cameron.example.com", "not an absolute URL"],
    ["/cameron", "not an absolute URL"],
    ["ftp://cameron.example.com", "http:// or https://"],
    ["https://cameron.example.com/app", "no path"],
    ["https://cameron.example.com/app/", "no path"],
    ["https://cameron.example.com/?x=1", "no query or fragment"],
    ["https://cameron.example.com?", "no query or fragment"],
    ["https://cameron.example.com/#top", "no query or fragment"],
    ["https://user:pw@cameron.example.com", "no user or password"],
  ])("rejects %s, naming the variable", (raw, why) => {
    expect(() => parseAppUrl(raw)).toThrow(/^CAMERON_APP_URL must be/);
    expect(() => parseAppUrl(raw)).toThrow(why);
  });
});

describe("readAppUrl", () => {
  it("returns the problem instead of throwing", () => {
    expect(readAppUrl()).toEqual({ problem: expect.stringContaining("CAMERON_APP_URL") });
    vi.stubEnv("CAMERON_APP_URL", "https://cameron.example.com");
    expect(readAppUrl()).toEqual({ url: "https://cameron.example.com" });
  });
});
