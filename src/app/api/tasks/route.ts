import { NextResponse } from "next/server";
import * as taskRepo from "@/lib/repositories/taskRepository";
import { defaultTimezone, listTasks } from "@/lib/tasks/registry";
import { readGlobalLimits, writeGlobalLimits } from "@/lib/tasks/settings";
import { MAX_OWN_TASKS } from "@/lib/tasks/ownTasks";
import { toLimitsView, toRunView, toTaskView } from "@/lib/tasks/view";
import * as grantRepo from "@/lib/repositories/toolGrantRepository";
import type { TasksResponse } from "@/types/task";
import { SetTaskLimitsRequest, firstIssue } from "./schema";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  try {
    const [settings, runs, global, runCounts] = await Promise.all([
      taskRepo.listSettings(),
      taskRepo.listRuns({ limit: 50 }),
      readGlobalLimits(),
      taskRepo.countRunsByTask(),
    ]);
    const byName = new Map(settings.map((s) => [s.taskName, s]));
    const now = new Date();
    const tasks = await listTasks();
    const zone = await defaultTimezone();
    const grants = await Promise.all(
      tasks.map((t) => grantRepo.listTools({ kind: "task", id: t.name })),
    );
    const body: TasksResponse = {
      tasks: tasks.map((t, i) =>
        toTaskView(t, byName.get(t.name), zone, now, grants[i], runCounts.get(t.name) ?? 0),
      ),
      runs: runs.map(toRunView),
      limits: toLimitsView(global),
      maxOwnTasks: MAX_OWN_TASKS,
    };
    return NextResponse.json(body);
  } catch (error) {
    console.error("Error listing tasks:", error);
    return NextResponse.json({ error: "Failed to list tasks" }, { status: 500 });
  }
}

/** Set (number) or clear (null) the limits for all tasks. Absent fields are left as they are. */
export async function PUT(request: Request) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const parsed = SetTaskLimitsRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 });
  try {
    return NextResponse.json(toLimitsView(await writeGlobalLimits(parsed.data)));
  } catch (error) {
    console.error("Error saving task limits:", error);
    return NextResponse.json({ error: "Failed to save task limits" }, { status: 500 });
  }
}
