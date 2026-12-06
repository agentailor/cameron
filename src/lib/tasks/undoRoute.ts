import { NextResponse } from "next/server";
import * as writeRecordRepo from "@/lib/repositories/writeRecordRepository";
import * as transactionRepo from "@/lib/repositories/transactionRepository";
import * as memoryRepo from "@/lib/repositories/memoryRepository";
import { MEMORY_LIMIT } from "@/lib/agent/tools/memory";
import { releaseFiles } from "@/lib/storage/fileCleanup";
import { toWriteRecordView, undoWrite, type UndoDeps, type UndoRefusal } from "./writes";

/** The one undo behind both routes (a run's page, and any write by id). Callers check the owner. */

const STATUS: Record<UndoRefusal, number> = {
  not_found: 404,
  not_undoable: 409,
  already_undone: 409,
  changed: 409,
  already_deleted: 409,
  title_taken: 409,
  already_exists: 409,
  memory_full: 409,
};

const deps: UndoDeps = {
  getWrite: writeRecordRepo.get,
  removeIfUnchanged: async (expected) => {
    const result = await transactionRepo.removeManyIfUnchanged(expected);
    if (result.status === "deleted") void releaseFiles(result.fileKeys, "undoing a write");
    return result;
  },
  markUndone: (id) => writeRecordRepo.markUndone(id),
  restoreMemories: memoryRepo.restoreMany,
  memoriesFit: async (more) => (await memoryRepo.count()) + more <= MEMORY_LIMIT,
  removeMemoryIfUnchanged: memoryRepo.removeIfUnchanged,
};

export async function undoResponse(writeId: string, scope: { runId?: string } = {}) {
  try {
    const result = await undoWrite(deps, writeId, scope);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, message: result.message },
        { status: STATUS[result.error] },
      );
    }
    return NextResponse.json(toWriteRecordView(result.write));
  } catch (error) {
    console.error("Error undoing a write:", error);
    return NextResponse.json(
      { error: "failed", message: "The undo failed; nothing was changed." },
      { status: 500 },
    );
  }
}
