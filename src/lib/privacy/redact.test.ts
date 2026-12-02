import { describe, expect, it } from "vitest";
import { REDACT_ALL, redactAddresses, redactDeep, redactText } from "./redact";

describe("redactText", () => {
  it("replaces every link, signed downloads and trackers included", () => {
    const text =
      "Download receipt https://58.email.stripe.com/CL0/https:%2F%2Fdashboard.stripe.com%2Freceipts" +
      "%2Fpdf%3Fs=em/1/0100=452 Download invoice\n" +
      "Questions? Visit our support site https://help.example.com or www.example.com/help.";
    expect(redactText(text, REDACT_ALL)).toBe(
      "Download receipt [link] Download invoice\n" +
        "Questions? Visit our support site [link] or [link].",
    );
  });

  it("redacts links before addresses, so a link holding an @ goes whole", () => {
    expect(
      redactText("See https://x.example/u/me@example.com?a=1 or mail me@example.com", REDACT_ALL),
    ).toBe("See [link] or mail [email address]");
  });

  it("keeps a link inside parentheses or brackets apart from them", () => {
    expect(redactText("(https://a.example/x) [https://b.example]", REDACT_ALL)).toBe(
      "([link]) [[link]]",
    );
  });

  it("redacts a link inside escaped JSON, and only the link", () => {
    // As a Gmail result arrives: "<" and ">" escaped, new lines as "\n" text.
    const json = String.raw`Help center<https://support.google.com/cloud/#topic=1>\n\nContact us`;
    expect(redactText(json, REDACT_ALL)).toBe(String.raw`Help center<[link]>\n\nContact us`);
    const ad = String.raw`billing<https://c.gle/AGSJxQ_x>`;
    expect(redactText(ad, REDACT_ALL)).toBe(String.raw`billing<[link]>`);
  });

  it("applies each switch on its own", () => {
    const text = "https://a.example/x and me@example.com";
    expect(redactText(text, { links: true, emails: false })).toBe("[link] and me@example.com");
    expect(redactText(text, { links: false, emails: true })).toBe(
      "https://a.example/x and [email address]",
    );
    expect(redactText(text, { links: false, emails: false })).toBe(text);
  });
});

it("redactAddresses leaves text without an address alone", () => {
  expect(redactAddresses("Paid $4 at 10:30 @ GitHub")).toBe("Paid $4 at 10:30 @ GitHub");
  expect(redactAddresses("mailto:a.b@c.dev")).toBe("mailto:[email address]");
});

describe("redactDeep", () => {
  it("redacts every string in a tool result and keeps its shape, ids and numbers", () => {
    const result = {
      id: "18c2f0a9b",
      total: 42.19,
      from: "Billing <billing@shop.example>",
      parts: [{ type: "text", text: "Invoice at https://shop.example/inv/1" }],
    };
    expect(redactDeep(result, REDACT_ALL)).toEqual({
      id: "18c2f0a9b",
      total: 42.19,
      from: "Billing <[email address]>",
      parts: [{ type: "text", text: "Invoice at [link]" }],
    });
  });

  it("keeps JSON in a string valid", () => {
    const json = JSON.stringify({ from: "a@b.example", url: "https://b.example/x" });
    expect(JSON.parse(redactDeep(json, REDACT_ALL))).toEqual({
      from: "[email address]",
      url: "[link]",
    });
  });

  it("returns the value untouched when nothing is redacted", () => {
    const value = { a: "me@example.com" };
    expect(redactDeep(value, { links: false, emails: false })).toBe(value);
  });
});
