import { describe, expect, it } from "vitest";
import {
  dragHasFiles,
  filesFromDrop,
  filesFromPaste,
  withPastedName,
  type TransferLike,
} from "./transferFiles";

const NOW = new Date(2026, 11, 15, 9, 5, 7);

function transfer(files: File[], text = ""): TransferLike {
  return { files, getData: (format) => (format === "text/plain" ? text : "") };
}

const png = (name = "image.png") =>
  new File([new Uint8Array([1, 2, 3])], name, { type: "image/png" });

describe("filesFromPaste", () => {
  it("attaches a clipboard image under a dated name", () => {
    const [file] = filesFromPaste(transfer([png()]), NOW);
    expect(file.name).toBe("pasted-image-2026-12-15-090507.png");
    expect(file.type).toBe("image/png");
    expect(file.size).toBe(3);
  });

  it("numbers several images of one paste", () => {
    const names = filesFromPaste(transfer([png(), png()]), NOW).map((f) => f.name);
    expect(names).toEqual([
      "pasted-image-2026-12-15-090507.png",
      "pasted-image-2026-12-15-090507-2.png",
    ]);
  });

  it("keeps a copied file's own name", () => {
    const [file] = filesFromPaste(transfer([png("receipt.png")]), NOW);
    expect(file.name).toBe("receipt.png");
  });

  it("leaves a paste with text to the text box, even with a picture of it", () => {
    expect(filesFromPaste(transfer([png()], "Coffee\t3.50"), NOW)).toEqual([]);
  });

  it("ignores whitespace-only text and empty or missing clipboards", () => {
    expect(filesFromPaste(transfer([png()], "  \n"), NOW)).toHaveLength(1);
    expect(filesFromPaste(transfer([], "hello"), NOW)).toEqual([]);
    expect(filesFromPaste(transfer([]), NOW)).toEqual([]);
    expect(filesFromPaste(null, NOW)).toEqual([]);
  });
});

describe("withPastedName", () => {
  it("uses jpg for a JPEG and names an unnamed file", () => {
    const jpeg = new File([new Uint8Array([1])], "", { type: "image/jpeg" });
    expect(withPastedName(jpeg, NOW).name).toBe("pasted-image-2026-12-15-090507.jpg");
  });
});

describe("drops", () => {
  it("takes every dropped file as it is", () => {
    const files = [png("a.png"), new File(["x"], "b.pdf", { type: "application/pdf" })];
    expect(filesFromDrop(transfer(files)).map((f) => f.name)).toEqual(["a.png", "b.pdf"]);
    expect(filesFromDrop(null)).toEqual([]);
  });

  it("only reacts to a drag carrying files", () => {
    expect(dragHasFiles(["Files"])).toBe(true);
    expect(dragHasFiles(["text/plain", "text/uri-list"])).toBe(false);
    expect(dragHasFiles(undefined)).toBe(false);
  });
});
