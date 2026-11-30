import { describe, expect, it } from "vitest";
import { normalizeOwner, parseAddress } from "./address";

describe("parseAddress", () => {
  it.each([
    ["ada@example.com", "ada@example.com"],
    ["  Ada@Example.COM ", "ada@example.com"],
    ["Ada <ada@example.com>", "ada@example.com"],
    ['"Lovelace, Ada" <ada@example.com>', "ada@example.com"],
    ['"Ada <boss@x.io>" <ada@example.com>', "ada@example.com"],
    ["ada+receipts@example.com", "ada+receipts@example.com"],
  ])("reads %s", (input, expected) => {
    expect(parseAddress(input)).toBe(expected);
  });

  it.each([
    "",
    "not an address",
    "ada@localhost",
    "a@x.io, b@x.io",
    "Ada <a@x.io>, Bob <b@x.io>",
    "Ada <a@x.io> <b@x.io>",
    "<a@x.io> trailing",
    'Ada "unclosed <a@x.io>',
    "ada@@example.com",
  ])("refuses %j", (input) => {
    expect(parseAddress(input)).toBeNull();
  });
});

describe("normalizeOwner", () => {
  it("accepts one plain address, lowercased", () => {
    expect(normalizeOwner(" Owner@Example.com ")).toBe("owner@example.com");
  });

  it("refuses a display-name form, a list, or nothing", () => {
    expect(normalizeOwner("Owner <owner@example.com>")).toBeNull();
    expect(normalizeOwner("a@x.io, b@x.io")).toBeNull();
    expect(normalizeOwner("")).toBeNull();
    expect(normalizeOwner(null)).toBeNull();
  });
});
