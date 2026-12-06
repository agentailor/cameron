import { requireOwner } from "@/lib/auth/requireOwner";
import { undoResponse } from "@/lib/tasks/undoRoute";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The owner undoes one write a run made. A click on the run page; no tool reaches this. */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string; writeId: string }> },
) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { id, writeId } = await params;
  return undoResponse(writeId, { runId: id });
}
