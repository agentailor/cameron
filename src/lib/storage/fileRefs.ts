/**
 * Pure helpers for deciding which uploaded files are still referenced. Imports only the key rule.
 * The reference map and the rules are in docs/ARCHITECTURE.md (Deleting files).
 *
 * A file counts as referenced when its key's UUID appears anywhere in a reference source, in any
 * form (a fileKey argument, an attachment's metadata, a pasted key). Matching on the UUID rather
 * than the whole key errs towards keeping: an orphan is acceptable, a dangling reference is not.
 */

import { isServableFileKey } from "./fileUrl";

const KEY_IN_TEXT =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9]{1,16}/g;
const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Upload keys (`<uuid>.<ext>`) mentioned in a text, each once. */
export function fileKeysIn(text: string): string[] {
  return [...new Set(text.match(KEY_IN_TEXT) ?? [])];
}

/** Every UUID mentioned in a text, lowercased: the reference side of the check. */
export function uuidsIn(text: string): string[] {
  return (text.match(UUID_IN_TEXT) ?? []).map((id) => id.toLowerCase());
}

/** The UUID an upload key was minted with; null for anything that isn't an upload key. */
export function uploadIdOf(key: string): string | null {
  return isServableFileKey(key) ? key.slice(0, 36).toLowerCase() : null;
}

/** A set of referenced upload ids, filled one source text at a time. */
export class ReferenceSet {
  private readonly ids = new Set<string>();

  add(text: string | null | undefined): void {
    if (text) for (const id of uuidsIn(text)) this.ids.add(id);
  }

  /** True for anything that isn't an upload key: what isn't ours is never deleted. */
  references(key: string): boolean {
    const id = uploadIdOf(key);
    return id === null || this.ids.has(id);
  }
}

/** The candidates nothing references: the only keys that may be deleted. */
export function unreferenced(candidates: Iterable<string>, refs: ReferenceSet): string[] {
  return [...new Set(candidates)].filter((key) => !refs.references(key));
}

/** Objects old enough to be past an upload still waiting for its message. */
export function olderThan<T extends { key: string; lastModified?: Date }>(
  objects: T[],
  minAgeMs: number,
  now: Date,
): T[] {
  return objects.filter(
    (o) => o.lastModified !== undefined && now.getTime() - o.lastModified.getTime() >= minAgeMs,
  );
}
