import { NextResponse } from "next/server";
import * as taskRepo from "@/lib/repositories/taskRepository";
import * as threadRepo from "@/lib/repositories/threadRepository";
import { deleteThreadCheckpoints } from "@/lib/agent/memory";
import { fileKeysOfThread, releaseFiles } from "@/lib/storage/fileCleanup";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Deletes a finished run's thread, from both stores. The run keeps its record and its writes;
 * its report goes with the thread.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { id } = await params;
  try {
    const run = await taskRepo.getRun(id);
    if (!run)
      return NextResponse.json({ error: "not_found", message: "Run not found" }, { status: 404 });
    if (!run.ref) {
      return NextResponse.json(
        { error: "no_thread", message: "This run has no transcript to delete." },
        { status: 409 },
      );
    }
    if (run.status === "running" || run.status === "paused") {
      return NextResponse.json(
        { error: "run_open", message: "This run is still open; it needs its transcript." },
        { status: 409 },
      );
    }
    // A done or failed run is final, so nothing resumes onto it. Checkpoints first, as the chat's
    // delete does: a failure leaves the thread in place and the delete retryable.
    const fileKeys = await fileKeysOfThread(run.ref);
    await deleteThreadCheckpoints(run.ref);
    await threadRepo.remove(run.ref);
    await taskRepo.detachThread(run.id, run.ref, new Date());
    // The run's recorded writes stay, and keep any file they name.
    void releaseFiles(fileKeys, "deleting a run's transcript");
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error deleting a run's thread:", error);
    return NextResponse.json(
      { error: "failed", message: "Couldn't delete the transcript." },
      { status: 500 },
    );
  }
}
