import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  threadIds: vi.fn(),
  threadText: vi.fn(),
  documentKeys: vi.fn(),
  writeTexts: vi.fn(),
  summaries: vi.fn(),
  memories: vi.fn(),
  deleteFile: vi.fn(),
  listFiles: vi.fn(),
}));

vi.mock("@/lib/repositories/threadRepository", () => ({ listAllIds: h.threadIds }));
vi.mock("@/lib/repositories/transactionRepository", () => ({
  listDocumentFileKeys: h.documentKeys,
}));
vi.mock("@/lib/repositories/writeRecordRepository", () => ({ listReferenceTexts: h.writeTexts }));
vi.mock("@/lib/repositories/taskRepository", () => ({ listRunSummaries: h.summaries }));
vi.mock("@/lib/repositories/memoryRepository", () => ({ list: h.memories }));
vi.mock("@/lib/agent/memory", () => ({ threadStateText: h.threadText }));
vi.mock("./objects", () => ({ deleteFile: h.deleteFile, listFiles: h.listFiles }));

const { deleteUnreferenced, fileKeysOfThread, findOrphans, releaseFiles } =
  await import("./fileCleanup");

const key = (n: number, ext = "png") => `${String(n).repeat(8)}-0000-4000-8000-000000000000.${ext}`;
const SHARED = key(1);
const ALONE = key(2, "pdf");
const LOGGED = key(3);
const WRITTEN = key(4);
const REMEMBERED = key(5);

const threads: Record<string, string> = {
  other: JSON.stringify({ content: [{ file_metadata: { key: SHARED } }] }),
};

beforeEach(() => {
  vi.clearAllMocks();
  h.threadIds.mockResolvedValue(Object.keys(threads));
  h.threadText.mockImplementation(async (id: string) => threads[id] ?? "");
  h.documentKeys.mockResolvedValue([LOGGED]);
  h.writeTexts.mockResolvedValue([JSON.stringify([{ fileKey: WRITTEN }, null])]);
  h.summaries.mockResolvedValue([]);
  h.memories.mockResolvedValue([{ title: "Receipt", content: `kept as ${REMEMBERED}` }]);
  h.deleteFile.mockResolvedValue(undefined);
});

describe("deleteUnreferenced", () => {
  it("deletes only what no thread, document, write or memory references", async () => {
    const release = await deleteUnreferenced([SHARED, ALONE, LOGGED, WRITTEN, REMEMBERED]);
    expect(h.deleteFile.mock.calls).toEqual([[ALONE]]);
    expect(release.deleted).toEqual([ALONE]);
    expect(release.kept.sort()).toEqual([SHARED, LOGGED, WRITTEN, REMEMBERED].sort());
  });

  it("reports a failed delete instead of throwing", async () => {
    h.deleteFile.mockRejectedValue(new Error("S3 down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await deleteUnreferenced([ALONE])).toMatchObject({ deleted: [], failed: [ALONE] });
  });

  it("checks nothing for no candidates", async () => {
    await deleteUnreferenced([]);
    expect(h.threadIds).not.toHaveBeenCalled();
  });
});

describe("releaseFiles", () => {
  it("deletes nothing and never throws when the reference check fails", async () => {
    h.documentKeys.mockRejectedValue(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await releaseFiles([ALONE], "test")).toBeNull();
    expect(h.deleteFile).not.toHaveBeenCalled();
  });

  it("runs one release after another", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const [a, b] = await Promise.all([releaseFiles([ALONE], "a"), releaseFiles([key(6)], "b")]);
    expect(a?.deleted).toEqual([ALONE]);
    expect(b?.deleted).toEqual([key(6)]);
  });
});

describe("fileKeysOfThread", () => {
  it("lists the upload keys a thread mentions", async () => {
    expect(await fileKeysOfThread("other")).toEqual([SHARED]);
  });
});

describe("findOrphans", () => {
  it("returns old upload keys nothing references, never recent or foreign objects", async () => {
    const now = new Date("2026-12-05T12:00:00Z");
    const old = new Date("2026-11-01T00:00:00Z");
    h.listFiles.mockResolvedValue([
      { key: SHARED, lastModified: old },
      { key: ALONE, lastModified: old },
      { key: key(7), lastModified: new Date("2026-12-05T11:00:00Z") },
      { key: "backup/notes.txt", lastModified: old },
    ]);
    expect((await findOrphans(24 * 3600_000, now)).map((o) => o.key)).toEqual([ALONE]);
  });
});
