import { NextResponse } from "next/server";
import * as taskRepo from "@/lib/repositories/taskRepository";
import * as threadRepo from "@/lib/repositories/threadRepository";
import { getTask } from "@/lib/tasks/registry";
import * as writeRecordRepo from "@/lib/repositories/writeRecordRepository";
import { runAnswerOf, toRunView } from "@/lib/tasks/view";
import { alwaysAllowable, toGrantsView } from "@/lib/tasks/grantsView";
import { listServerTools } from "@/lib/tasks/toolInfo";
import { toWriteRecordView } from "@/lib/tasks/writes";
import { fetchThreadHistory } from "@/services/agentService";
import type { TaskRunDetail } from "@/types/task";
import type { AppRun } from "@/lib/repositories/taskRepository";
import * as usageRepo from "@/lib/repositories/modelUsageRepository";
import { getHistory } from "@/lib/agent/memory";
import { addUp, usageOfMessages } from "@/lib/usage/usage";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A task run from before calls were recorded is read from its replies: its thread is its own. */
async function usageOfRun(run: AppRun) {
  const recorded = await usageRepo.listForRun(run.id);
  const calls =
    recorded.length === 0 && run.ref && run.sourceKind === "task"
      ? usageOfMessages(await getHistory(run.ref))
      : recorded;
  return calls.length > 0 ? addUp(calls) : null;
}

/** One run's record. Read-only: a paused run is resumed with POST …/resume. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { id } = await params;
  try {
    const run = await taskRepo.getRun(id);
    if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });

    const [history, lastError, grantedTools, writes, threadDeletedAt, latest, saved, usage] =
      await Promise.all([
        run.ref ? fetchThreadHistory(run.ref) : Promise.resolve([]),
        run.ref ? threadRepo.getRunError(run.ref) : Promise.resolve(null),
        taskRepo.getRunGrants(run.id),
        writeRecordRepo.listForRun(run.id),
        taskRepo.getThreadDeletedAt(run.id),
        run.ref ? taskRepo.findRunByThread(run.ref) : Promise.resolve(null),
        taskRepo.getRunSummary(run.id),
        usageOfRun(run),
      ]);
    // The failure is its own field here, not the chat's trailing error message.
    const messages = history.filter((m) => m.type !== "error");
    const task = run.sourceKind === "task" ? await getTask(run.taskName) : undefined;
    // What a paused task run's approval cards may offer to always allow; the resume checks again.
    const allowable =
      task && run.status === "paused"
        ? alwaysAllowable(
            toGrantsView({
              task: task.name,
              granted: [],
              suggested: [],
              servers: await listServerTools(),
            }),
          )
        : [];
    const detail: TaskRunDetail = {
      run: toRunView(run),
      task: task ? { name: task.name, description: task.description } : null,
      grantedTools,
      models: run.models ?? [],
      usage,
      alwaysAllowable: allowable,
      summary: runAnswerOf({ isLatest: latest?.id === run.id, messages, saved }),
      lastError,
      messages,
      writes: writes.map(toWriteRecordView),
      threadDeletedAt: threadDeletedAt?.toISOString() ?? null,
    };
    return NextResponse.json(detail);
  } catch (error) {
    console.error("Error loading task run:", error);
    return NextResponse.json({ error: "Failed to load the run" }, { status: 500 });
  }
}
