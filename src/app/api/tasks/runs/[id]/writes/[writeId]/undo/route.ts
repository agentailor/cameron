import { NextResponse } from "next/server";
import * as runWriteRepo from "@/lib/repositories/runWriteRepository";
import * as transactionRepo from "@/lib/repositories/transactionRepository";
import { toRunWriteView, undoWrite, type UndoDeps, type UndoRefusal } from "@/lib/tasks/writes";
import { requireOwner } from "@/lib/auth/requireOwner";
import { releaseFiles } from "@/lib/storage/fileCleanup";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const STATUS: Record<UndoRefusal, number> = {
  not_found: 404,
  not_undoable: 409,
  already_undone: 409,
  changed: 409,
  already_deleted: 409,
};

const deps: UndoDeps = {
  getWrite: runWriteRepo.get,
  removeIfUnchanged: async (expected) => {
    const result = await transactionRepo.removeManyIfUnchanged(expected);
    if (result.status === "deleted") void releaseFiles(result.fileKeys, "undoing a run's write");
    return result;
  },
  markUndone: (id) => runWriteRepo.markUndone(id),
};

/** The owner undoes one write a run made. A click on the run page; no tool reaches this. */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string; writeId: string }> },
) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { id, writeId } = await params;
  try {
    const result = await undoWrite(deps, id, writeId);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, message: result.message },
        { status: STATUS[result.error] },
      );
    }
    return NextResponse.json(toRunWriteView(result.write));
  } catch (error) {
    console.error("Error undoing a run's write:", error);
    return NextResponse.json(
      { error: "failed", message: "The undo failed; nothing was changed." },
      { status: 500 },
    );
  }
}
