import { NextResponse } from "next/server";
import * as taskRepo from "@/lib/repositories/taskRepository";
import * as runWriteRepo from "@/lib/repositories/runWriteRepository";
import { defaultTimezone, listTasks } from "@/lib/tasks/registry";
import { RECENT_RUNS, comingUpOf, countWrites, toHomeRun } from "@/lib/tasks/home";
import { toTaskView } from "@/lib/tasks/view";
import type { HomeResponse } from "@/types/home";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** What Home and the header's needs-you count show. Read-only. */
export async function GET() {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  try {
    const [paused, recent, settings] = await Promise.all([
      taskRepo.listRunsWithSummary({ status: ["paused"] }),
      taskRepo.listRunsWithSummary({
        status: ["running", "done", "failed"],
        limit: RECENT_RUNS,
      }),
      taskRepo.listSettings(),
    ]);
    const counts = countWrites(
      await runWriteRepo.outlinesForRuns([...paused, ...recent].map((r) => r.run.id)),
    );
    const byName = new Map(settings.map((s) => [s.taskName, s]));
    const now = new Date();
    const zone = await defaultTimezone();
    const tasks = (await listTasks()).map((t) => toTaskView(t, byName.get(t.name), zone, now));
    const body: HomeResponse = {
      needsYou: paused.map((r) => toHomeRun(r, counts)),
      recent: recent.map((r) => toHomeRun(r, counts)),
      ...comingUpOf(tasks),
    };
    return NextResponse.json(body);
  } catch (error) {
    console.error("Error loading home:", error);
    return NextResponse.json({ error: "Failed to load home" }, { status: 500 });
  }
}
