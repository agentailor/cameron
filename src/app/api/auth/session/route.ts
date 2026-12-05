import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Whether this tab's session still holds: 204, or 401. The chat asks after a dropped stream. */
export async function GET() {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
