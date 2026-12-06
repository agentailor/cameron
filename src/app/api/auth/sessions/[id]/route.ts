import { NextResponse } from "next/server";
import { clientIp, userAgent } from "@/lib/auth/clientInfo";
import { readSignInConfig, trustsProxy } from "@/lib/auth/config";
import { isOwner } from "@/lib/auth/owner";
import { requireOwner } from "@/lib/auth/requireOwner";
import { sessionState } from "@/lib/auth/session";
import { logSignIn } from "@/lib/auth/signInLog";
import * as sessionRepo from "@/lib/repositories/sessionRepository";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const notFound = () =>
  NextResponse.json(
    { error: "not_found", message: "That is not one of your active sessions." },
    { status: 404 },
  );

/** Signs another session out. Never this one (that is Sign out) and never one that isn't the owner's. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { owner } = access;
  if (!owner.email || !owner.sessionId) {
    return NextResponse.json(
      { error: "no_sessions", message: "Sign-in isn't configured, so there are no sessions." },
      { status: 409 },
    );
  }

  const { id } = await params;
  if (id === owner.sessionId) {
    return NextResponse.json(
      { error: "current_session", message: "Use Sign out to end this session." },
      { status: 400 },
    );
  }
  const owners = readSignInConfig(process.env)?.owners ?? [];
  const now = new Date();
  const session = await sessionRepo.findById(id);
  if (!session || !isOwner(session.ownerEmail, owners) || sessionState(session, now) !== "active") {
    return notFound();
  }
  if (!(await sessionRepo.revoke(id, now))) return notFound();

  await logSignIn({
    kind: "session_revoked",
    detail: { revokedSessionId: id },
    sessionId: owner.sessionId,
    ip: clientIp(request.headers, trustsProxy(process.env)),
    userAgent: userAgent(request.headers),
  });
  return NextResponse.json({ success: true });
}
