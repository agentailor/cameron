import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/requireOwner";
import * as securityLog from "@/lib/repositories/securityEventRepository";
import { toLogRow } from "@/lib/security/eventWords";
import { QuerySchema } from "./schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** One page of the security log, newest first; `cursor*` is the previous page's `nextCursor`. */
export async function GET(request: Request) {
  const access = await requireOwner();
  if (!access.ok) return access.response;

  const parsed = QuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_query", message: "Invalid query." },
      { status: 400 },
    );
  }
  const { limit, cursorOccurredAt, cursorId } = parsed.data;
  const page = await securityLog.list({
    limit,
    cursor: cursorOccurredAt && cursorId ? { occurredAt: cursorOccurredAt, id: cursorId } : null,
  });
  return NextResponse.json({ rows: page.rows.map(toLogRow), nextCursor: page.nextCursor });
}
