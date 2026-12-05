import { describe, expect, it } from "vitest";
import { ATTEMPT_MAX_AGE_SECONDS, decodeAttempt, encodeAttempt, safeReturnTo } from "./attempt";

const NOW = 1_800_000_000_000;
const ATTEMPT = { state: "s", nonce: "n", verifier: "v", returnTo: "/tasks?x=1", startedAt: NOW };

describe("safeReturnTo", () => {
  it("keeps a path on this site", () => {
    expect(safeReturnTo("/tasks/runs/1?tab=a")).toBe("/tasks/runs/1?tab=a");
  });

  it("refuses other origins and protocol-relative paths", () => {
    for (const raw of ["https://evil.example", "//evil.example", "/\\evil.example", "evil", ""]) {
      expect(safeReturnTo(raw)).toBe("/");
    }
    expect(safeReturnTo(null)).toBe("/");
    expect(safeReturnTo("/\u0000x")).toBe("/");
  });

  it("never returns to the sign-in flow itself", () => {
    expect(safeReturnTo("/sign-in?error=refused")).toBe("/");
    expect(safeReturnTo("/api/auth/callback")).toBe("/");
  });
});

describe("attempt cookie", () => {
  it("round-trips", () => {
    expect(decodeAttempt(encodeAttempt(ATTEMPT), NOW + 1000)).toEqual(ATTEMPT);
  });

  it("is dropped once older than its max age", () => {
    const raw = encodeAttempt(ATTEMPT);
    expect(decodeAttempt(raw, NOW + ATTEMPT_MAX_AGE_SECONDS * 1000)).not.toBeNull();
    expect(decodeAttempt(raw, NOW + ATTEMPT_MAX_AGE_SECONDS * 1000 + 1)).toBeNull();
    expect(decodeAttempt(raw, NOW - 1)).toBeNull();
  });

  it("refuses a missing, malformed or incomplete cookie", () => {
    expect(decodeAttempt(undefined, NOW)).toBeNull();
    expect(decodeAttempt("not-json", NOW)).toBeNull();
    expect(decodeAttempt(encodeAttempt({ ...ATTEMPT, nonce: "" }), NOW)).toBeNull();
  });

  it("re-checks the return path it carries", () => {
    const raw = encodeAttempt({ ...ATTEMPT, returnTo: "//evil.example" });
    expect(decodeAttempt(raw, NOW)?.returnTo).toBe("/");
  });
});
