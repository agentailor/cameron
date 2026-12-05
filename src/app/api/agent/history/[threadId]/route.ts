import { NextResponse } from "next/server";
import { fetchThreadHistory } from "@/services/agentService";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ threadId: string }> }) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  // In Next.js 15 dynamic route handlers, params is now async.
  const { threadId } = await params;

  const messages = await fetchThreadHistory(threadId);
  return NextResponse.json(messages, { status: 200 });
}
