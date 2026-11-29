import { NextResponse } from "next/server";
import * as taskRepo from "@/lib/repositories/taskRepository";
import * as threadRepo from "@/lib/repositories/threadRepository";
import { getTask } from "@/lib/tasks/registry";
import * as runWriteRepo from "@/lib/repositories/runWriteRepository";
import { runSummaryOf, toRunView } from "@/lib/tasks/view";
import { toRunWriteView } from "@/lib/tasks/writes";
import { fetchThreadHistory } from "@/services/agentService";
import type { TaskRunDetail } from "@/types/task";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** One run's record. Read-only: a paused run is resumed with POST …/resume. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const run = await taskRepo.getRun(id);
    if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });

    const [history, lastError, grantedTools, writes, threadDeletedAt, missingAccess] =
      await Promise.all([
        run.ref ? fetchThreadHistory(run.ref) : Promise.resolve([]),
        run.ref ? threadRepo.getRunError(run.ref) : Promise.resolve(null),
        taskRepo.getRunGrants(run.id),
        runWriteRepo.listForRun(run.id),
        taskRepo.getThreadDeletedAt(run.id),
        taskRepo.getRunMissingAccess(run.id),
      ]);
    // The failure is its own field here, not the chat's trailing error message.
    const messages = history.filter((m) => m.type !== "error");
    const task = getTask(run.taskName);
    const detail: TaskRunDetail = {
      run: toRunView(run),
      task: task ? { name: task.name, description: task.description } : null,
      grantedTools,
      summary: runSummaryOf(messages),
      lastError,
      messages,
      writes: writes.map(toRunWriteView),
      threadDeletedAt: threadDeletedAt?.toISOString() ?? null,
      missingAccess: run.status === "paused" ? missingAccess : null,
    };
    return NextResponse.json(detail);
  } catch (error) {
    console.error("Error loading task run:", error);
    return NextResponse.json({ error: "Failed to load the run" }, { status: 500 });
  }
}
