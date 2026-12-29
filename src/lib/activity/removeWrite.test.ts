import { describe, expect, it, vi } from "vitest";
import { removeWriteRecord, type RemoveWriteDeps } from "./removeWrite";
import type { WriteRecord } from "@/types/writeRecord";

const KEY = "3f2b8c1e-5d4a-4c7e-9b1f-0a2d6e8c4b71.pdf";

const stored = (over: Partial<WriteRecord> = {}): WriteRecord => ({
  id: "w1",
  origin: "chat",
  runId: null,
  threadId: "t1",
  toolCallId: "c1",
  tool: "log_from_document",
  allowance: "approved",
  args: { fileKey: KEY },
  result: { ok: true },
  targets: null,
  before: null,
  model: null,
  createdAt: new Date("2026-12-01T10:00:00Z"),
  undoneAt: null,
  ...over,
});

function deps(record: WriteRecord | null, removed = true): RemoveWriteDeps {
  return { getWrite: vi.fn(async () => record), remove: vi.fn(async () => removed) };
}

describe("removeWriteRecord", () => {
  it("deletes the row and returns the file keys it named, read first", async () => {
    const d = deps(stored());
    const order: string[] = [];
    (d.getWrite as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      order.push("read");
      return stored();
    });
    (d.remove as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      order.push("delete");
      return true;
    });
    expect(await removeWriteRecord(d, "w1")).toEqual({ ok: true, fileKeys: [KEY] });
    expect(order).toEqual(["read", "delete"]);
  });

  it("finds keys in the result and the snapshots too", async () => {
    const r = await removeWriteRecord(
      deps(stored({ args: {}, result: { note: `see ${KEY}` } })),
      "w1",
    );
    expect(r).toEqual({ ok: true, fileKeys: [KEY] });
  });

  it("has no keys to free when the record names none", async () => {
    expect(await removeWriteRecord(deps(stored({ args: {}, result: { ok: true } })), "w1")).toEqual(
      {
        ok: true,
        fileKeys: [],
      },
    );
  });

  it("refuses an unknown record, deleting nothing", async () => {
    const d = deps(null);
    const r = await removeWriteRecord(d, "nope");
    expect(r).toMatchObject({ ok: false, error: "not_found" });
    expect(d.remove).not.toHaveBeenCalled();
  });

  it("refuses a record that went between the read and the delete", async () => {
    expect(await removeWriteRecord(deps(stored(), false), "w1")).toMatchObject({
      ok: false,
      error: "not_found",
    });
  });
});
