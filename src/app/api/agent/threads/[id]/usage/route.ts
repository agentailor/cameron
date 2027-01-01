import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/requireOwner";
import { getHistory } from "@/lib/agent/memory";
import * as threadRepo from "@/lib/repositories/threadRepository";
import * as usageRepo from "@/lib/repositories/modelUsageRepository";
import { threadUsageOf } from "@/lib/usage/usage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Tokens and cost of one chat, in total and per message the owner sent. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { id } = await params;
  const thread = await threadRepo.getById(id);
  if (thread?.kind !== "chat") {
    return NextResponse.json({ error: "Chat not found" }, { status: 404 });
  }
  try {
    const [messages, recorded] = await Promise.all([getHistory(id), usageRepo.listForThread(id)]);
    return NextResponse.json(threadUsageOf(messages, recorded));
  } catch (error) {
    console.error(`[usage] could not read the usage of thread ${id}:`, error);
    return NextResponse.json({ error: "Could not load this chat's usage" }, { status: 500 });
  }
}
