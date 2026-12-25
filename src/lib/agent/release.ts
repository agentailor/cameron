import { CAMERON_RELEASE } from "@/lib/version";

/**
 * Which release a run was on. Every checkpoint is written with `cameronRelease` in its metadata;
 * a paused run that resumes reads it back from the latest one, and an approved call that no longer
 * fits its tool isn't run (pausedCallCheck.ts). Pure: the checkpoint read is passed in.
 *
 * Stamped in the saver, not passed as run metadata: LangGraph JS keeps only its own keys
 * (`source`, `step`, `parents`) on a checkpoint and drops `config.metadata`, so this covers
 * every invocation (chat, task runs, email runs, evals) with one seam.
 */

export const RELEASE_METADATA_KEY = "cameronRelease";

/** Makes every `put` on a checkpointer store the release in the checkpoint's metadata. */
export function stampReleases<T extends { put: (...args: any[]) => Promise<any> }>( // eslint-disable-line @typescript-eslint/no-explicit-any
  saver: T,
  release: string = CAMERON_RELEASE,
): T {
  const put = saver.put.bind(saver);
  saver.put = ((config: unknown, checkpoint: unknown, metadata: object, versions: unknown) =>
    put(
      config,
      checkpoint,
      { ...metadata, [RELEASE_METADATA_KEY]: release },
      versions,
    )) as T["put"];
  return saver;
}

/** The release a checkpoint's metadata records; null for one written before this was recorded. */
export function releaseOf(metadata: unknown): string | null {
  const value = (metadata as Record<string, unknown> | null | undefined)?.[RELEASE_METADATA_KEY];
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** A pause created on another release than the one running now. */
export interface ReleaseChange {
  askedOn: string;
  current: string;
}

/** Null when the pause is from this release, or from one that recorded nothing (unknown). */
export function releaseChangeOf(
  askedOn: string | null,
  current: string = CAMERON_RELEASE,
): ReleaseChange | null {
  return askedOn && askedOn !== current ? { askedOn, current } : null;
}

/**
 * The release change an approval must be checked against (pausedCallCheck.ts). A failed read
 * refuses the resume: taken as no change, it would run the call unchecked.
 */
export async function releaseChangeForApproval(
  threadId: string,
  read: (threadId: string) => Promise<string | null>,
  current: string = CAMERON_RELEASE,
): Promise<{ ok: true; change: ReleaseChange | null } | { ok: false; error: string }> {
  try {
    const change = releaseChangeOf(await read(threadId), current);
    if (change) logChange(threadId, change);
    return { ok: true, change };
  } catch (e) {
    console.error("[agent] could not read the release a thread paused on:", e);
    return {
      ok: false,
      error:
        "Cameron couldn't check whether it was updated since it asked. Nothing was resumed; try again.",
    };
  }
}

function logChange(threadId: string, change: ReleaseChange): void {
  console.warn(
    `[agent] thread ${threadId} resumes on release ${change.current}, paused on ${change.askedOn}`,
  );
}

/**
 * Reads the release a paused thread was paused on and, when it differs from this one, logs the
 * change (from -> to). For answers to a question, which run no new call: a failed read is no
 * change, and the resume goes on. An approval uses `releaseChangeForApproval`.
 */
export async function releaseChangeOnResume(
  threadId: string,
  read: (threadId: string) => Promise<string | null>,
  current: string = CAMERON_RELEASE,
): Promise<ReleaseChange | null> {
  try {
    const change = releaseChangeOf(await read(threadId), current);
    if (change) logChange(threadId, change);
    return change;
  } catch (e) {
    console.error("[agent] could not read the release a thread paused on:", e);
    return null;
  }
}
