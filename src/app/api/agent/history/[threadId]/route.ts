import { NextResponse } from "next/server";
import { fetchChatState } from "@/services/agentService";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ threadId: string }> }) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  // In Next.js 15 dynamic route handlers, params is now async.
  const { threadId } = await params;

  try {
    return NextResponse.json(await fetchChatState(threadId), { status: 200 });
  } catch (e) {
    console.error(`[agent] could not read the history of thread ${threadId}:`, e);
    return NextResponse.json({ error: "Could not load this chat" }, { status: 500 });
  }
}
