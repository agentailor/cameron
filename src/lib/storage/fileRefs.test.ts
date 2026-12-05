import { describe, expect, it } from "vitest";
import { ReferenceSet, fileKeysIn, olderThan, unreferenced, uploadIdOf } from "./fileRefs";

const A = "3f2b9c1e-8a4d-4f6e-9b2a-1c3d5e7f9a0b";
const B = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

describe("fileKeysIn", () => {
  it("finds keys in an attachment reference, JSON metadata and tool arguments", () => {
    const text = JSON.stringify({
      content: [
        { type: "text", text: `[Attached file: r.png (image/png, 3 bytes). fileKey: ${A}.png]\n` },
        { file_metadata: { key: `${B}.pdf` } },
      ],
      tool_calls: [{ args: { fileKey: `${A}.png` } }],
    });
    expect(fileKeysIn(text).sort()).toEqual([`${A}.png`, `${B}.pdf`].sort());
  });

  it("finds a key right after an escaped newline", () => {
    expect(fileKeysIn(JSON.stringify(`see\n${A}.csv`))).toEqual([`${A}.csv`]);
  });

  it("finds nothing in text without a key", () => {
    expect(fileKeysIn(`thread ${A} has no extension`)).toEqual([]);
  });
});

describe("ReferenceSet", () => {
  it("references a key whose UUID appears anywhere, in any case or form", () => {
    const refs = new ReferenceSet();
    refs.add(`a pasted ${A.toUpperCase()} without its extension`);
    expect(refs.references(`${A}.png`)).toBe(true);
    expect(refs.references(`${B}.png`)).toBe(false);
  });

  it("never offers a key that isn't an upload key for deletion", () => {
    const refs = new ReferenceSet();
    expect(refs.references("backups/db.sql")).toBe(true);
    expect(unreferenced(["backups/db.sql", `${B}.pdf`], refs)).toEqual([`${B}.pdf`]);
  });

  it("ignores empty sources", () => {
    const refs = new ReferenceSet();
    refs.add(null);
    refs.add(undefined);
    refs.add("");
    expect(unreferenced([`${A}.png`], refs)).toEqual([`${A}.png`]);
  });
});

describe("unreferenced", () => {
  it("keeps every referenced key and returns each unreferenced one once", () => {
    const refs = new ReferenceSet();
    refs.add(`{"fileKey":"${A}.png"}`);
    expect(unreferenced([`${A}.png`, `${B}.pdf`, `${B}.pdf`], refs)).toEqual([`${B}.pdf`]);
  });
});

describe("uploadIdOf", () => {
  it("returns the UUID of an upload key only", () => {
    expect(uploadIdOf(`${A}.png`)).toBe(A);
    expect(uploadIdOf(A)).toBeNull();
  });
});

describe("olderThan", () => {
  it("leaves out recent objects and objects without a date", () => {
    const now = new Date("2026-12-05T12:00:00Z");
    const old = { key: "old", lastModified: new Date("2026-12-03T12:00:00Z") };
    const recent = { key: "recent", lastModified: new Date("2026-12-05T11:00:00Z") };
    const undated = { key: "undated" };
    expect(olderThan([old, recent, undated], 24 * 3600_000, now)).toEqual([old]);
  });
});
