import { requireOwner } from "@/lib/auth/requireOwner";
import { undoResponse } from "@/lib/tasks/undoRoute";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The owner undoes one recorded write, whatever started it. A click; no tool reaches this. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { id } = await params;
  return undoResponse(id);
}
