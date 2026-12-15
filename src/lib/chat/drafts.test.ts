import { describe, expect, it } from "vitest";
import {
  DRAFT_MAX_AGE_MS,
  DRAFTS_STORAGE_KEY,
  MAX_DRAFTS,
  NEW_CHAT_DRAFT,
  clearAllDrafts,
  clearDraft,
  draftKeyFor,
  readDraft,
  saveDraft,
} from "./drafts";

/** An in-memory `Storage`, optionally refusing writes like a full or private-mode store. */
function memoryStorage({ refuseWrites = false } = {}): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => void map.delete(k),
    setItem: (k, v) => {
      if (refuseWrites) throw new Error("QuotaExceededError");
      map.set(k, v);
    },
  };
}

const T0 = 1_800_000_000_000;

describe("composer drafts", () => {
  it("keys a thread by its id and the new-chat screen by its own key", () => {
    expect(draftKeyFor("3f0c9b8e-1d2a-4c5b-9e7f-0a1b2c3d4e5f")).toBe(
      "3f0c9b8e-1d2a-4c5b-9e7f-0a1b2c3d4e5f",
    );
    expect(draftKeyFor(null)).toBe(NEW_CHAT_DRAFT);
  });

  it("saves and restores each key on its own", () => {
    const s = memoryStorage();
    saveDraft("a", "half a thought", s, T0);
    saveDraft(NEW_CHAT_DRAFT, "home text", s, T0);
    expect(readDraft("a", s, T0)).toBe("half a thought");
    expect(readDraft(NEW_CHAT_DRAFT, s, T0)).toBe("home text");
    expect(readDraft("b", s, T0)).toBeNull();
  });

  it("keeps the text exactly, whitespace included", () => {
    const s = memoryStorage();
    saveDraft("a", "  line one\nline two ", s, T0);
    expect(readDraft("a", s, T0)).toBe("  line one\nline two ");
  });

  it("removes a draft when it is cleared or emptied, and the key once none is left", () => {
    const s = memoryStorage();
    saveDraft("a", "x", s, T0);
    saveDraft("b", "y", s, T0);
    clearDraft("a", s);
    expect(readDraft("a", s, T0)).toBeNull();
    saveDraft("b", "   ", s, T0);
    expect(readDraft("b", s, T0)).toBeNull();
    expect(s.getItem(DRAFTS_STORAGE_KEY)).toBeNull();
  });

  it("drops drafts older than the limit", () => {
    const s = memoryStorage();
    saveDraft("old", "x", s, T0);
    saveDraft("new", "y", s, T0 + DRAFT_MAX_AGE_MS);
    expect(readDraft("old", s, T0 + DRAFT_MAX_AGE_MS + 1)).toBeNull();
    expect(readDraft("new", s, T0 + DRAFT_MAX_AGE_MS + 1)).toBe("y");
    // Gone from storage at the next save, not just hidden.
    saveDraft("other", "z", s, T0 + DRAFT_MAX_AGE_MS + 1);
    expect(s.getItem(DRAFTS_STORAGE_KEY)).not.toContain('"old"');
  });

  it("keeps only the most recent drafts past the cap", () => {
    const s = memoryStorage();
    for (let i = 0; i <= MAX_DRAFTS; i++) saveDraft(`t${i}`, "x", s, T0 + i);
    const now = T0 + MAX_DRAFTS;
    expect(readDraft("t0", s, now)).toBeNull();
    expect(readDraft("t1", s, now)).toBe("x");
    expect(readDraft(`t${MAX_DRAFTS}`, s, now)).toBe("x");
    expect(Object.keys(JSON.parse(s.getItem(DRAFTS_STORAGE_KEY)!))).toHaveLength(MAX_DRAFTS);
  });

  it("reads malformed storage as no drafts and recovers on the next save", () => {
    const s = memoryStorage();
    s.setItem(DRAFTS_STORAGE_KEY, "not json");
    expect(readDraft("a", s, T0)).toBeNull();
    s.setItem(DRAFTS_STORAGE_KEY, JSON.stringify({ a: { text: 1 }, b: "x", c: null }));
    expect(readDraft("a", s, T0)).toBeNull();
    saveDraft("d", "ok", s, T0);
    expect(JSON.parse(s.getItem(DRAFTS_STORAGE_KEY)!)).toEqual({ d: { text: "ok", savedAt: T0 } });
  });

  it("never throws when storage is missing or refuses", () => {
    expect(readDraft("a", null)).toBeNull();
    expect(() => saveDraft("a", "x", null)).not.toThrow();
    expect(() => saveDraft("a", "x", memoryStorage({ refuseWrites: true }))).not.toThrow();
  });

  it("clears every draft at once", () => {
    const s = memoryStorage();
    saveDraft("a", "x", s, T0);
    saveDraft(NEW_CHAT_DRAFT, "y", s, T0);
    clearAllDrafts(s);
    expect(s.getItem(DRAFTS_STORAGE_KEY)).toBeNull();
  });
});
