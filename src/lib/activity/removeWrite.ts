import { fileKeysIn } from "@/lib/storage/fileRefs";
import type { WriteRecord } from "@/types/writeRecord";

/**
 * Removes one record from Activity: the record only, never the expense or memory it wrote. Pure
 * over its deps. The caller frees the returned file keys after this returns (releaseFiles).
 */

export interface RemoveWriteDeps {
  getWrite(id: string): Promise<WriteRecord | null>;
  remove(id: string): Promise<boolean>;
}

export type RemoveWriteResult =
  | { ok: true; fileKeys: string[] }
  | { ok: false; error: "not_found"; message: string };

export async function removeWriteRecord(
  deps: RemoveWriteDeps,
  id: string,
): Promise<RemoveWriteResult> {
  const notFound: RemoveWriteResult = {
    ok: false,
    error: "not_found",
    message: "There is no such record.",
  };
  const write = await deps.getWrite(id);
  if (!write) return notFound;
  // The keys are read before the row goes, or there is nothing left to read them from.
  const fileKeys = fileKeysIn(JSON.stringify([write.args, write.result, write.before]));
  if (!(await deps.remove(id))) return notFound;
  return { ok: true, fileKeys };
}
