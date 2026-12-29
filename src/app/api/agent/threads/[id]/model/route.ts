import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/requireOwner";
import { ModelSettingsError, checkChatModel } from "@/lib/agent/modelSettings";
import * as threadRepo from "@/lib/repositories/threadRepository";
import { ThreadModel } from "./schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

const notFound = () => NextResponse.json({ error: "Chat not found" }, { status: 404 });

/** The model one chat uses, when it isn't the default. Runs have none: they use the default. */
export async function GET(_request: Request, { params }: Context) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const thread = await threadRepo.getById((await params).id);
  if (thread?.kind !== "chat") return notFound();
  return NextResponse.json({ model: thread.model });
}

export async function PUT(request: Request, { params }: Context) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const parsed = ThreadModel.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "provider and model required" }, { status: 400 });
  }
  try {
    const model = await checkChatModel(parsed.data);
    if (!(await threadRepo.setModel((await params).id, model))) return notFound();
    return NextResponse.json({ model });
  } catch (error) {
    if (error instanceof ModelSettingsError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}

export async function DELETE(_request: Request, { params }: Context) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  if (!(await threadRepo.setModel((await params).id, null))) return notFound();
  return NextResponse.json({ model: null });
}
