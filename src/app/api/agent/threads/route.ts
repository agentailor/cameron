import { NextRequest, NextResponse } from "next/server";
import type { Thread } from "@/types/message";
import type { ThreadRecord } from "@/types/mcp";
import * as threadRepo from "@/lib/repositories/threadRepository";
import { ModelSettingsError, checkChatModel } from "@/lib/agent/modelSettings";
import { deleteThreadCheckpoints } from "@/lib/agent/memory";
import { fileKeysOfThread, releaseFiles } from "@/lib/storage/fileCleanup";
import { UpdateThreadBody, DeleteThreadBody, ListThreadsQuery, CreateThreadBody } from "./schema";
import { THREAD_BUSY, claimThread } from "@/lib/chat/runClaims";
import { DEFAULT_THREAD_TITLE } from "@/lib/format/threadTitle";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function toWire(t: ThreadRecord): Thread {
  return {
    id: t.id,
    title: t.title,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

export async function GET(req: NextRequest) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const url = new URL(req.url);
  const parsed = ListThreadsQuery.safeParse({
    limit: url.searchParams.get("limit") ?? undefined,
    cursorUpdatedAt: url.searchParams.get("cursorUpdatedAt") ?? undefined,
    cursorId: url.searchParams.get("cursorId") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid pagination parameters" }, { status: 400 });
  }
  const { limit, cursorUpdatedAt, cursorId } = parsed.data;

  // Both halves of the cursor or neither — a half cursor would silently page from the top.
  if (Boolean(cursorUpdatedAt) !== Boolean(cursorId)) {
    return NextResponse.json(
      { error: "cursorUpdatedAt and cursorId must be provided together" },
      { status: 400 },
    );
  }

  const page = await threadRepo.list({
    limit,
    cursor: cursorUpdatedAt && cursorId ? { updatedAt: cursorUpdatedAt, id: cursorId } : null,
  });

  return NextResponse.json(
    { threads: page.rows.map(toWire), total: page.total, nextCursor: page.nextCursor },
    { status: 200 },
  );
}

export async function POST(req: NextRequest) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  // Body is optional: a bare POST still creates an untitled thread.
  const raw = await req.json().catch(() => ({}));
  const parsed = CreateThreadBody.safeParse(raw ?? {});
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid title or model" }, { status: 400 });
  }
  try {
    const created = await threadRepo.create({
      title: parsed.data.title?.trim() || DEFAULT_THREAD_TITLE,
      model: parsed.data.model ? await checkChatModel(parsed.data.model) : null,
    });
    return NextResponse.json(toWire(created), { status: 201 });
  } catch (error) {
    if (error instanceof ModelSettingsError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}

export async function PATCH(req: NextRequest) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  try {
    const parsed = UpdateThreadBody.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "id and title required" }, { status: 400 });
    }
    const { id, title } = parsed.data;
    const updated = await threadRepo.rename(id, title);
    if (!updated) {
      return NextResponse.json({ error: "Thread not found" }, { status: 404 });
    }
    return NextResponse.json(toWire(updated), { status: 200 });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Update failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  let release: (() => void) | null = null;
  try {
    const parsed = DeleteThreadBody.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Thread id required" }, { status: 400 });
    }
    const { id } = parsed.data;

    const existing = await threadRepo.getById(id);
    if (!existing) {
      return NextResponse.json({ error: "Thread not found" }, { status: 404 });
    }

    // A run still working would write its history back after the delete.
    release = claimThread(id);
    if (!release) {
      return NextResponse.json(
        {
          error: "Cameron is still working on this chat. Delete it when it is done.",
          code: THREAD_BUSY,
        },
        { status: 409 },
      );
    }

    // Read before it goes: the files this conversation referenced.
    const fileKeys = await fileKeysOfThread(id);

    // Checkpoints before metadata: a failure here leaves the thread visible and retryable.
    await deleteThreadCheckpoints(id);

    const deleted = await threadRepo.remove(id);
    if (!deleted) {
      return NextResponse.json({ error: "Thread not found" }, { status: 404 });
    }
    void releaseFiles(fileKeys, "deleting a chat");

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Delete failed";
    return NextResponse.json({ error: message }, { status: 500 });
  } finally {
    release?.();
  }
}
