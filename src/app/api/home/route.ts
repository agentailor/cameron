import { NextResponse } from "next/server";
import * as taskRepo from "@/lib/repositories/taskRepository";
import * as writeRecordRepo from "@/lib/repositories/writeRecordRepository";
import { defaultTimezone, listTasks } from "@/lib/tasks/registry";
import {
  RECENT_RUNS,
  comingUpOf,
  countWrites,
  homeHeaderOf,
  pendingAmountOf,
  toHomeRun,
} from "@/lib/tasks/home";
import { pendingCallsOf } from "@/lib/channels/notifications";
import { ownerTimezone } from "@/lib/config/timezone";
import { fetchThreadHistory } from "@/services/agentService";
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
      await writeRecordRepo.outlinesForRuns([...paused, ...recent].map((r) => r.run.id)),
    );
    const byName = new Map(settings.map((s) => [s.taskName, s]));
    const now = new Date();
    const zone = await defaultTimezone();
    const tasks = (await listTasks()).map((t) => toTaskView(t, byName.get(t.name), zone, now));
    const upcoming = comingUpOf(tasks);
    const { timezone } = await ownerTimezone();
    // Only an approval pause has calls to read; a failed read leaves that tile without an amount.
    const amounts = await Promise.all(
      paused.map(async ({ run }) => {
        if (run.pauseReason !== "approval" || !run.ref) return null;
        try {
          return pendingAmountOf(pendingCallsOf(await fetchThreadHistory(run.ref)));
        } catch {
          return null;
        }
      }),
    );
    const body: HomeResponse = {
      header: homeHeaderOf(now, timezone, upcoming.comingUp[0]?.nextRunAt ?? null),
      timezone,
      needsYou: paused.map((r, i) => toHomeRun(r, counts, amounts[i])),
      recent: recent.map((r) => toHomeRun(r, counts)),
      ...upcoming,
    };
    return NextResponse.json(body);
  } catch (error) {
    console.error("Error loading home:", error);
    return NextResponse.json({ error: "Failed to load home" }, { status: 500 });
  }
}
