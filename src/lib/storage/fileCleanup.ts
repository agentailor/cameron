import * as threadRepo from "@/lib/repositories/threadRepository";
import * as transactionRepo from "@/lib/repositories/transactionRepository";
import * as writeRecordRepo from "@/lib/repositories/writeRecordRepository";
import * as taskRepo from "@/lib/repositories/taskRepository";
import * as memoryRepo from "@/lib/repositories/memoryRepository";
import { threadStateText } from "@/lib/agent/memory";
import { ReferenceSet, fileKeysIn, olderThan, unreferenced } from "./fileRefs";
import { deleteFile, listFiles, type ListedFile } from "./objects";

/**
 * Deletes uploaded files once nothing references them. SERVER ONLY. The reference map, the order
 * (database first, storage after, best effort) and the cost are in docs/ARCHITECTURE.md
 * (Deleting files). Loads without S3 credentials (`objects.ts`), since tool modules import it.
 */

/** The upload keys a thread's conversation mentions. Read it before the thread is deleted. */
export async function fileKeysOfThread(threadId: string): Promise<string[]> {
  return fileKeysIn(await threadStateText(threadId));
}

/** The upload keys a set of runs' recorded writes mention. Read before the runs are deleted. */
export async function fileKeysOfRunWrites(runIds: string[]): Promise<string[]> {
  return fileKeysIn((await writeRecordRepo.listReferenceTexts(runIds)).join("\n"));
}

/**
 * Every reference that remains: logged documents (a transaction's file), every thread's
 * conversation, recorded run writes, run summaries and memories.
 */
export async function collectReferences(): Promise<ReferenceSet> {
  const refs = new ReferenceSet();
  for (const key of await transactionRepo.listDocumentFileKeys()) refs.add(key);
  for (const text of await writeRecordRepo.listReferenceTexts()) refs.add(text);
  for (const summary of await taskRepo.listRunSummaries()) refs.add(summary);
  for (const memory of await memoryRepo.list()) refs.add(`${memory.title}\n${memory.content}`);
  for (const threadId of await threadRepo.listAllIds()) refs.add(await threadStateText(threadId));
  return refs;
}

export interface Release {
  deleted: string[];
  kept: string[];
  failed: string[];
}

/** Delete each candidate nothing references; a failed delete is reported, not thrown. */
export async function deleteUnreferenced(candidates: string[]): Promise<Release> {
  const unique = [...new Set(candidates)];
  if (unique.length === 0) return { deleted: [], kept: [], failed: [] };
  const refs = await collectReferences();
  const toDelete = unreferenced(unique, refs);
  const release: Release = {
    deleted: [],
    kept: unique.filter((k) => !toDelete.includes(k)),
    failed: [],
  };
  for (const key of toDelete) {
    try {
      await deleteFile(key);
      release.deleted.push(key);
    } catch (error) {
      console.error(`[files] could not delete ${key}:`, error);
      release.failed.push(key);
    }
  }
  return release;
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * After a deletion committed: delete the files it referenced that nothing else does. Detached and
 * one at a time; never throws, so it can't fail the owner's action. Returns the settled work, for
 * tests and scripts.
 */
export function releaseFiles(keys: string[], after: string): Promise<Release | null> {
  if (keys.length === 0) return Promise.resolve(null);
  const work = queue.then(async () => {
    try {
      const release = await deleteUnreferenced(keys);
      if (release.deleted.length > 0 || release.failed.length > 0) {
        console.info(
          `[files] after ${after}: deleted ${release.deleted.length}, still referenced ` +
            `${release.kept.length}, failed ${release.failed.length}`,
        );
      }
      return release;
    } catch (error) {
      console.error(`[files] reference check after ${after} failed; no file deleted:`, error);
      return null;
    }
  });
  queue = work;
  return work;
}

/** Uploads at least this old that nothing references. Newer ones may await their message. */
export const ORPHAN_MIN_AGE_MS = 24 * 60 * 60 * 1000;

/** Upload-key objects older than `minAgeMs` that nothing references. Other objects are ignored. */
export async function findOrphans(
  minAgeMs = ORPHAN_MIN_AGE_MS,
  now = new Date(),
): Promise<ListedFile[]> {
  const old = olderThan(await listFiles(), minAgeMs, now);
  const refs = await collectReferences();
  const loose = new Set(
    unreferenced(
      old.map((o) => o.key),
      refs,
    ),
  );
  return old.filter((o) => loose.has(o.key));
}
