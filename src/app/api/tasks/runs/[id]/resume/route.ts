import { NextResponse } from "next/server";
import { getResumer } from "@/lib/tasks/resumeRun";
import type { ResumeRefusalCode } from "@/lib/tasks/resume";
import { ResumeRunRequest } from "./schema";
import { requireOwner } from "@/lib/auth/requireOwner";
import { actorOf } from "@/lib/security/approvalLog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const STATUS: Record<ResumeRefusalCode, number> = {
  not_found: 404,
  not_paused: 409,
  already_resuming: 409,
  refused: 400,
};

/** Resume a paused run on the server; the page that asked may close right after. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { id } = await params;
  const parsed = ResumeRunRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "invalid",
        message: "Send every pending decision, or every answer. Nothing was resumed.",
      },
      { status: 400 },
    );
  }
  try {
    const result = await getResumer().resume(
      id,
      parsed.data,
      actorOf(request.headers, access.owner),
    );
    if (!result.ok) {
      return NextResponse.json(
        { error: result.code, message: result.message },
        { status: STATUS[result.code] },
      );
    }
    return NextResponse.json({ status: "running" }, { status: 202 });
  } catch (error) {
    console.error("Error resuming task run:", error);
    return NextResponse.json(
      { error: "refused", message: "Couldn't read what the run is waiting on. Nothing resumed." },
      { status: 500 },
    );
  }
}
