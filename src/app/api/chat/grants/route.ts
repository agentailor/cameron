import { NextResponse } from "next/server";
import { readChatGrants, saveChatGrants } from "@/lib/chat/chatGrants";
import { SetGrantsRequest } from "@/app/api/tasks/[name]/grants/schema";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** What chat may do without asking, and every tool that could be granted. */
export async function GET() {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  try {
    return NextResponse.json(await readChatGrants());
  } catch (error) {
    console.error("Error listing chat grants:", error);
    return NextResponse.json({ error: "Failed to list grants" }, { status: 500 });
  }
}

/** Replace chat's grants. Applies from the next message. */
export async function PUT(request: Request) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const parsed = SetGrantsRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  try {
    const result = await saveChatGrants(parsed.data.tools);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json(result.view);
  } catch (error) {
    console.error("Error saving chat grants:", error);
    return NextResponse.json({ error: "Failed to save grants" }, { status: 500 });
  }
}
