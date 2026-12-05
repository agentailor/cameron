import { describe, expect, it } from "vitest";
import { isOwner, matchOwner } from "./owner";

const OWNERS = ["owner@example.com"];

describe("matchOwner", () => {
  it("accepts a listed, verified email, ignoring case and spaces", () => {
    expect(matchOwner({ email: " Owner@Example.COM ", email_verified: true }, OWNERS)).toEqual({
      ok: true,
      email: "owner@example.com",
    });
  });

  it("refuses an unverified email, even the owner's", () => {
    for (const email_verified of [false, "true", 1, undefined]) {
      expect(matchOwner({ email: "owner@example.com", email_verified }, OWNERS)).toEqual({
        ok: false,
        reason: "email_unverified",
      });
    }
  });

  it("gives the same reason for an unverified stranger, so it reveals nothing about the list", () => {
    expect(matchOwner({ email: "x@example.com", email_verified: false }, OWNERS)).toEqual(
      matchOwner({ email: "owner@example.com", email_verified: false }, OWNERS),
    );
  });

  it("refuses a verified email that isn't listed", () => {
    expect(matchOwner({ email: "owner@example.org", email_verified: true }, OWNERS)).toEqual({
      ok: false,
      reason: "not_owner",
    });
  });

  it("refuses a token with no email", () => {
    expect(matchOwner({ email_verified: true }, OWNERS)).toMatchObject({ reason: "not_owner" });
    expect(matchOwner({ email: 42, email_verified: true }, OWNERS)).toMatchObject({
      reason: "not_owner",
    });
  });
});

describe("isOwner", () => {
  it("ends a session whose owner was removed from the list", () => {
    expect(isOwner("owner@example.com", OWNERS)).toBe(true);
    expect(isOwner("owner@example.com", ["someone@example.com"])).toBe(false);
  });
});
