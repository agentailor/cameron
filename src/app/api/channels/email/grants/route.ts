import { NextResponse } from "next/server";
import { readEmailGrants, saveEmailGrants } from "@/lib/channels/emailGrants";
import { SetGrantsRequest } from "@/app/api/tasks/[name]/grants/schema";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** What email may do without asking: Cameron's own writes only. */
export async function GET() {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  try {
    return NextResponse.json(await readEmailGrants());
  } catch (error) {
    console.error("Error listing email grants:", error);
    return NextResponse.json({ error: "Failed to list grants" }, { status: 500 });
  }
}

/** Replace email's grants. Applies from the next message; a run in progress keeps its own. */
export async function PUT(request: Request) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const parsed = SetGrantsRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  try {
    const result = await saveEmailGrants(parsed.data.tools);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json(result.view);
  } catch (error) {
    console.error("Error saving email grants:", error);
    return NextResponse.json({ error: "Failed to save grants" }, { status: 500 });
  }
}
