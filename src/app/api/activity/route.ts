import { NextResponse } from "next/server";
import * as writeRecordRepo from "@/lib/repositories/writeRecordRepository";
import * as taskRepo from "@/lib/repositories/taskRepository";
import { parseCursor } from "@/lib/activity/cursor";
import { MAX_PAGE, DEFAULT_PAGE, activityPage } from "@/lib/activity/page";
import { parseFilter } from "@/lib/activity/view";
import { ownerTimezone } from "@/lib/config/timezone";
import type { ActivityResponse } from "@/types/activity";
import { requireOwner } from "@/lib/auth/requireOwner";
import { ActivityQuery } from "./schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Everything Cameron did, writes and runs merged, newest first. Read-only. */
export async function GET(request: Request) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const params = new URL(request.url).searchParams;
  const parsed = ActivityQuery.safeParse({
    limit: params.get("limit") ?? undefined,
    cursor: params.get("cursor") ?? undefined,
  });
  const cursor = parsed.success ? parseCursor(parsed.data.cursor) : null;
  if (!parsed.success || (parsed.data.cursor && !cursor)) {
    return NextResponse.json({ error: "Invalid pagination parameters" }, { status: 400 });
  }
  try {
    const page = await activityPage(
      { listWrites: writeRecordRepo.listActivity, listRuns: taskRepo.listActivity },
      parseFilter(params),
      cursor,
      Math.min(parsed.data.limit ?? DEFAULT_PAGE, MAX_PAGE),
    );
    const { timezone } = await ownerTimezone();
    const body: ActivityResponse = { ...page, timezone };
    return NextResponse.json(body);
  } catch (error) {
    console.error("Error loading activity:", error);
    return NextResponse.json({ error: "Failed to load activity" }, { status: 500 });
  }
}
