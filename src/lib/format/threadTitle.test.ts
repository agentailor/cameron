import { describe, expect, it } from "vitest";
import { withPastedName } from "@/lib/chat/transferFiles";
import { deriveThreadTitle, DEFAULT_THREAD_TITLE } from "./threadTitle";

describe("deriveThreadTitle", () => {
  it("uses a short message as-is", () => {
    expect(deriveThreadTitle("Log a coffee")).toBe("Log a coffee");
  });

  it("collapses whitespace and newlines", () => {
    expect(deriveThreadTitle("  Log   a\ncoffee  ")).toBe("Log a coffee");
  });

  it("falls back when the message has no usable text", () => {
    expect(deriveThreadTitle("   ")).toBe(DEFAULT_THREAD_TITLE);
    expect(deriveThreadTitle("")).toBe(DEFAULT_THREAD_TITLE);
  });

  it("uses the text, not the files, when there is both", () => {
    expect(deriveThreadTitle("Log this", ["receipt.pdf"])).toBe("Log this");
  });

  it("names a message with only files after the first one", () => {
    expect(deriveThreadTitle("", ["receipt.pdf"])).toBe("Uploaded receipt.pdf");
    expect(deriveThreadTitle(" ", ["a.pdf", "b.png", "c.png"])).toBe("Uploaded a.pdf and 2 more");
  });

  it("keeps the count after a long file name", () => {
    const title = deriveThreadTitle("", [`${"statement-".repeat(10)}.pdf`, "b.pdf"]);
    expect(title).toMatch(/^Uploaded statement-.*… and 1 more$/);
    expect(title.length).toBeLessThanOrEqual(52);
  });

  it("doesn't show the generated name of a pasted image", () => {
    // The real function, so a change to the names it makes fails here.
    const now = new Date(2026, 11, 25, 10, 30, 0);
    const pasted = [0, 1].map(
      (i) => withPastedName(new File(["x"], "image.png", { type: "image/png" }), now, i).name,
    );
    expect(deriveThreadTitle("", [pasted[0]])).toBe("Pasted image");
    expect(deriveThreadTitle("", pasted)).toBe("2 pasted images");
    expect(deriveThreadTitle("", [pasted[0], "receipt.pdf"])).toBe(
      "Uploaded receipt.pdf and 1 more",
    );
  });

  it("truncates long messages at a word boundary, not mid-word", () => {
    const source = "What did I spend on dining out across all of last month and the month before";
    const title = deriveThreadTitle(source);
    expect(title.endsWith("…")).toBe(true);
    expect(title.length).toBeLessThanOrEqual(49);
    // The defect being avoided is a cut-off token like "dini…": every word kept must be a
    // complete word from the source, not a prefix of one.
    const words = title.slice(0, -1).trim().split(" ");
    expect(source.split(" ")).toEqual(expect.arrayContaining(words));
  });

  it("does not strand a single word when the first space comes very early", () => {
    const title = deriveThreadTitle(`Supercalifragilisticexpialidocious ${"x".repeat(60)}`);
    expect(title.length).toBeGreaterThan(20);
  });

  it("drops trailing punctuation before the ellipsis", () => {
    const title = deriveThreadTitle(`${"word ".repeat(20)}`.trim());
    expect(title).not.toMatch(/[\s.,;:!?-]…$/);
  });
});
