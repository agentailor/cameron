import { describe, expect, it } from "vitest";
import { claimedType, isUtf8Text, sniffBinaryType, verifyFileType } from "./fileType";

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(
    parts.flatMap((p) => (typeof p === "string" ? Array.from(Buffer.from(p, "utf-8")) : p)),
  );

const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "IHDR...");
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0], "JFIF");
const PDF = bytes("%PDF-1.7\n%", [0xe2, 0xe3, 0xcf, 0xd3], "\n1 0 obj");
const CSV = bytes("date,amount,note\n2026-01-02,12.50,Café\n");

describe("verifyFileType", () => {
  it.each([
    ["image/png", PNG, "image/png", "png"],
    ["image/jpeg", JPEG, "image/jpeg", "jpg"],
    ["image/jpg", JPEG, "image/jpeg", "jpg"],
    ["application/pdf", PDF, "application/pdf", "pdf"],
    ["text/csv", CSV, "text/csv", "csv"],
    ["application/csv", CSV, "text/csv", "csv"],
    ["text/plain", bytes("hello"), "text/plain", "txt"],
    ["text/markdown", bytes("# Notes"), "text/markdown", "md"],
  ])("accepts %s whose bytes match, as its canonical type", (claim, data, type, ext) => {
    expect(verifyFileType(data, claim, "f")).toEqual({ ok: true, type, ext });
  });

  it("accepts a PDF header within the first 1024 bytes", () => {
    const padded = bytes(Array(200).fill(0x20), "%PDF-1.4\n");
    expect(verifyFileType(padded, "application/pdf").ok).toBe(true);
  });

  it("refuses a PDF header past the first 1024 bytes", () => {
    const late = bytes(Array(1100).fill(0x20), "%PDF-1.4\n");
    expect(verifyFileType(late, "application/pdf")).toMatchObject({ error: "type_mismatch" });
  });

  it("refuses a text file renamed to .png, naming what it is", () => {
    const result = verifyFileType(bytes("just some notes"), "image/png", "receipt.png");
    expect(result).toMatchObject({ ok: false, error: "type_mismatch" });
    if (!result.ok) {
      expect(result.message).toContain('"receipt.png"');
      expect(result.message).toContain("PNG");
    }
  });

  it.each([
    [JPEG, "image/png", "image/jpeg", "jpg"],
    [PNG, "image/jpeg", "image/png", "png"],
    [PNG, "image/jpg", "image/png", "png"],
  ])(
    "accepts an image claimed as the other image type, as what it is",
    (data, claim, type, ext) => {
      expect(verifyFileType(data, claim, "r")).toEqual({ ok: true, type, ext });
    },
  );

  it("names the real type when the bytes are another accepted type", () => {
    const result = verifyFileType(PDF, "image/png", "r.png");
    expect(result).toMatchObject({ ok: false, error: "type_mismatch" });
    if (!result.ok) expect(result.message).toContain("a PDF");
  });

  it.each([
    [PNG, "application/pdf"],
    [JPEG, "application/pdf"],
    [PNG, "text/plain"],
  ])("refuses an image claimed as a PDF or text", (data, claim) => {
    expect(verifyFileType(data, claim, "f")).toMatchObject({ error: "type_mismatch" });
  });

  it("refuses an image claimed as text", () => {
    expect(verifyFileType(PNG, "text/csv", "t.csv")).toMatchObject({ error: "type_mismatch" });
  });

  it("lets a text file mention %PDF- after its first bytes", () => {
    expect(verifyFileType(bytes("note: %PDF-1.7 is a header"), "text/plain").ok).toBe(true);
  });

  it("refuses text with a NUL byte (UTF-16 or binary)", () => {
    const utf16 = new Uint8Array(Buffer.from("date,amount", "utf16le"));
    expect(verifyFileType(utf16, "text/csv", "t.csv")).toMatchObject({ error: "not_text" });
  });

  it("refuses text that isn't valid UTF-8", () => {
    const latin1 = bytes("caf", [0xe9], ",12");
    expect(verifyFileType(latin1, "text/csv", "t.csv")).toMatchObject({ error: "not_text" });
  });

  it("accepts a UTF-8 byte order mark", () => {
    expect(verifyFileType(bytes([0xef, 0xbb, 0xbf], "a,b"), "text/csv").ok).toBe(true);
  });

  it("refuses an empty file", () => {
    expect(verifyFileType(new Uint8Array(), "image/png")).toMatchObject({ error: "empty_file" });
  });

  it("refuses a type Cameron doesn't store", () => {
    expect(verifyFileType(PNG, "image/gif", "a.gif")).toMatchObject({
      error: "unsupported_type",
    });
  });

  it("reads application/octet-stream by the file's extension, text types only", () => {
    expect(verifyFileType(CSV, "application/octet-stream", "t.csv")).toMatchObject({
      ok: true,
      type: "text/csv",
    });
    expect(verifyFileType(PNG, "application/octet-stream", "r.png")).toMatchObject({
      error: "unsupported_type",
    });
  });
});

describe("helpers", () => {
  it("claimedType ignores parameters and case", () => {
    expect(claimedType("Text/CSV; charset=utf-8")).toBe("text/csv");
  });

  it("sniffBinaryType knows none of a text file", () => {
    expect(sniffBinaryType(CSV)).toBeNull();
  });

  it("isUtf8Text accepts multi-byte characters", () => {
    expect(isUtf8Text(bytes("€ 12 – ok"))).toBe(true);
  });
});
