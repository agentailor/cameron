import { describe, expect, it } from "vitest";
import {
  SESSION_COOKIE_NAMES,
  attemptCookieName,
  cookieAttributes,
  isSecureAppUrl,
  isWellFormedToken,
  sessionCookieName,
} from "./cookies";

describe("cookie names", () => {
  it("use __Host- when the app is served over https", () => {
    expect(isSecureAppUrl("https://cameron.example.com")).toBe(true);
    expect(isSecureAppUrl("http://localhost:3100")).toBe(false);
    expect(sessionCookieName(true)).toBe("__Host-cameron_session");
    expect(sessionCookieName(false)).toBe("cameron_session");
    expect(attemptCookieName(true)).toBe("__Host-cameron_sign_in");
    expect(SESSION_COOKIE_NAMES).toContain(sessionCookieName(true));
    expect(SESSION_COOKIE_NAMES).toContain(sessionCookieName(false));
  });
});

describe("cookieAttributes", () => {
  it("is HttpOnly, SameSite=Lax, Path=/ and Secure only over https", () => {
    expect(cookieAttributes(true, 60)).toEqual({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: true,
      maxAge: 60,
    });
    expect(cookieAttributes(false, 60).secure).toBe(false);
  });

  it("never sets a Domain, which __Host- forbids", () => {
    expect(cookieAttributes(true, 60)).not.toHaveProperty("domain");
  });

  it("clears with a zero max age", () => {
    expect(cookieAttributes(true, -5).maxAge).toBe(0);
  });
});

describe("isWellFormedToken", () => {
  it("accepts 43 base64url characters only", () => {
    expect(isWellFormedToken("a".repeat(43))).toBe(true);
    expect(isWellFormedToken("a".repeat(42))).toBe(false);
    expect(isWellFormedToken(`${"a".repeat(42)}=`)).toBe(false);
    expect(isWellFormedToken(undefined)).toBe(false);
  });
});
