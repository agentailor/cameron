/**
 * What the owner typed in a message box and didn't send, kept in the browser so leaving the page
 * doesn't lose it. One draft per thread, plus one for the new-chat screen, which has no thread
 * until its first message is sent.
 *
 * Text only: an attachment is an uploaded file, and a file only a draft refers to is one that
 * `pnpm files:orphans` may delete, so a restored draft would point at nothing.
 *
 * Everything sits under one localStorage key, so pruning is one read: a draft not touched for
 * `DRAFT_MAX_AGE_MS` is dropped, and past `MAX_DRAFTS` the oldest go first. Sending clears the
 * draft, deleting a thread clears its draft, and signing out clears them all.
 */

export const DRAFTS_STORAGE_KEY = "cameron_composer_drafts";

/** The new-chat screen's draft. Thread ids are uuids, so this can't collide with one. */
export const NEW_CHAT_DRAFT = "new-chat";

export const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_DRAFTS = 50;

interface Draft {
  text: string;
  savedAt: number;
}

type Drafts = Record<string, Draft>;

/** The draft key for a thread, or the new-chat screen's when there is none yet. */
export function draftKeyFor(threadId: string | null): string {
  return threadId ?? NEW_CHAT_DRAFT;
}

/** The browser's storage, or null where there is none or it refuses (private mode, SSR). */
function defaultStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function isDraft(value: unknown): value is Draft {
  if (typeof value !== "object" || value === null) return false;
  const { text, savedAt } = value as Record<string, unknown>;
  return typeof text === "string" && typeof savedAt === "number" && Number.isFinite(savedAt);
}

/** Every stored draft still worth keeping; anything malformed reads as absent. */
function readAll(storage: Storage, now: number): Drafts {
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage.getItem(DRAFTS_STORAGE_KEY) ?? "{}");
  } catch {
    return {};
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
  return prune(parsed as Record<string, unknown>, now);
}

/** Drops malformed and stale drafts, then keeps the `MAX_DRAFTS` most recent. */
function prune(drafts: Record<string, unknown>, now: number): Drafts {
  const kept = Object.entries(drafts)
    .filter((entry): entry is [string, Draft] => isDraft(entry[1]))
    .filter(([, d]) => d.text.trim() !== "" && now - d.savedAt <= DRAFT_MAX_AGE_MS)
    .sort(([, a], [, b]) => b.savedAt - a.savedAt)
    .slice(0, MAX_DRAFTS);
  return Object.fromEntries(kept);
}

function writeAll(storage: Storage, drafts: Drafts): void {
  try {
    if (Object.keys(drafts).length === 0) storage.removeItem(DRAFTS_STORAGE_KEY);
    else storage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(drafts));
  } catch {
    // Full or refused: a draft is a convenience, never worth an error.
  }
}

/** The saved draft for a key, or null. */
export function readDraft(
  key: string,
  storage: Storage | null = defaultStorage(),
  now = Date.now(),
): string | null {
  if (!storage) return null;
  return readAll(storage, now)[key]?.text ?? null;
}

/** Saves a key's draft; blank text removes it. Prunes the rest on the way. */
export function saveDraft(
  key: string,
  text: string,
  storage: Storage | null = defaultStorage(),
  now = Date.now(),
): void {
  if (!storage) return;
  const drafts = readAll(storage, now);
  if (text.trim() === "") delete drafts[key];
  else drafts[key] = { text, savedAt: now };
  writeAll(storage, prune(drafts, now));
}

/** Removes a key's draft (sent, or its thread deleted). */
export function clearDraft(key: string, storage: Storage | null = defaultStorage()): void {
  saveDraft(key, "", storage);
}

/** Removes every draft (signing out). */
export function clearAllDrafts(storage: Storage | null = defaultStorage()): void {
  try {
    storage?.removeItem(DRAFTS_STORAGE_KEY);
  } catch {
    // Nothing to do.
  }
}
