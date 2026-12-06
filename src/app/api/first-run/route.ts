import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/requireOwner";
import { readFirstRun } from "@/lib/firstRun/state";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Which first-run step is next, and whether there is any data yet. Read-only. */
export async function GET() {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  try {
    return NextResponse.json(await readFirstRun());
  } catch (error) {
    console.error("Error reading first run:", error);
    return NextResponse.json({ error: "Failed to read first run" }, { status: 500 });
  }
}
