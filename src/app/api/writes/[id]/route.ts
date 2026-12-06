import { NextResponse } from "next/server";
import * as writeRecordRepo from "@/lib/repositories/writeRecordRepository";
import { removeWriteRecord } from "@/lib/activity/removeWrite";
import { releaseFiles } from "@/lib/storage/fileCleanup";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The owner removes one record from Activity. Only the record: what it wrote stays. A file only
 * this record named is freed afterwards. A click; no tool reaches this.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { id } = await params;
  try {
    const result = await removeWriteRecord(
      { getWrite: writeRecordRepo.get, remove: writeRecordRepo.remove },
      id,
    );
    if (!result.ok) {
      return NextResponse.json({ error: result.error, message: result.message }, { status: 404 });
    }
    void releaseFiles(result.fileKeys, "removing a write record");
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error removing a write record:", error);
    return NextResponse.json(
      { error: "failed", message: "The record wasn't removed." },
      { status: 500 },
    );
  }
}
