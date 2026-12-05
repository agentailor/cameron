import { describe, expect, it } from "vitest";
import { isSessionExpired, signInHref } from "./sessionExpiry";

const ORIGIN = "https://cameron.example.com";

describe("isSessionExpired", () => {
  it("is a 401 from Cameron's own /api", () => {
    expect(isSessionExpired(401, "/api/home", ORIGIN)).toBe(true);
    expect(isSessionExpired(401, `${ORIGIN}/api/tasks?x=1`, ORIGIN)).toBe(true);
    expect(isSessionExpired(401, "/api", ORIGIN)).toBe(true);
  });

  it("ignores other statuses, other paths and other origins", () => {
    expect(isSessionExpired(403, "/api/home", ORIGIN)).toBe(false);
    expect(isSessionExpired(200, "/api/home", ORIGIN)).toBe(false);
    expect(isSessionExpired(401, "/apiary", ORIGIN)).toBe(false);
    expect(isSessionExpired(401, "/tasks", ORIGIN)).toBe(false);
    expect(isSessionExpired(401, "https://mcp.example.com/api/x", ORIGIN)).toBe(false);
  });
});

describe("signInHref", () => {
  it("comes back to the page it left", () => {
    expect(signInHref("/tasks/runs/7", "?x=1")).toBe("/sign-in?next=%2Ftasks%2Fruns%2F7%3Fx%3D1");
    expect(signInHref("/", "")).toBe("/sign-in");
  });
});
