import { NextResponse } from "next/server";
import * as taskRepo from "@/lib/repositories/taskRepository";
import { defaultTimezone, getTask } from "@/lib/tasks/registry";
import { toTaskView } from "@/lib/tasks/view";
import * as grantRepo from "@/lib/repositories/toolGrantRepository";
import { deleteOwnTask } from "@/lib/tasks/ownTasks";
import { firstIssue } from "../schema";
import { UpdateTaskRequest } from "./schema";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Turn a task on or off, and/or set (number) or clear (null) its own timeout and retries.
 * On starts its clock now: earlier slots never run.
 */
export async function PUT(request: Request, { params }: { params: Promise<{ name: string }> }) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { name } = await params;
  const task = await getTask(name);
  if (!task) return NextResponse.json({ error: "Task not found" }, { status: 404 });

  const parsed = UpdateTaskRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 });
  const { enabled, emailSummary, ...limits } = parsed.data;
  if (enabled === undefined && emailSummary === undefined && Object.keys(limits).length === 0) {
    return NextResponse.json(
      { error: "Nothing to change: send enabled, emailSummary, timeoutMinutes or maxRetries" },
      { status: 400 },
    );
  }

  try {
    if (Object.keys(limits).length > 0) await taskRepo.setLimits(name, limits);
    if (enabled !== undefined) await taskRepo.setEnabled(name, enabled);
    if (emailSummary !== undefined) await taskRepo.setEmailSummary(name, emailSummary);
    const setting = await taskRepo.getSetting(name);
    const grants = await grantRepo.listTools({ kind: "task", id: name });
    return NextResponse.json(
      toTaskView(task, setting ?? undefined, await defaultTimezone(), new Date(), grants),
    );
  } catch (error) {
    console.error("Error updating task:", error);
    return NextResponse.json({ error: "Failed to update task" }, { status: 500 });
  }
}

/**
 * Delete one of the owner's tasks, with its runs, their records and conversations, its setting
 * and grants. What its runs wrote to the ledger stays. Refused for a built-in task, and while a
 * run is open.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { name } = await params;
  try {
    const result = await deleteOwnTask(name);
    if (result.ok) return NextResponse.json({ deleted: name, runs: result.runs });
    if (result.error === "run_open") {
      return NextResponse.json(
        {
          error: "run_open",
          message: "A run of this task is still open. You can delete the task once it finishes.",
          runId: result.runId,
        },
        { status: 409 },
      );
    }
    if (result.error === "built_in") {
      return NextResponse.json(
        { error: "built_in", message: "Built-in tasks can't be deleted." },
        { status: 400 },
      );
    }
    return NextResponse.json({ error: "not_found", message: "Task not found" }, { status: 404 });
  } catch (error) {
    console.error("Error deleting task:", error);
    return NextResponse.json(
      { error: "failed", message: "Couldn't delete the task." },
      { status: 500 },
    );
  }
}
