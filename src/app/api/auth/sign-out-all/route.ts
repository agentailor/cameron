import { NextResponse } from "next/server";
import { getAppUrl } from "@/lib/config/app-url";
import { clientIp, userAgent } from "@/lib/auth/clientInfo";
import { readSignInConfig, trustsProxy } from "@/lib/auth/config";
import { isSecureAppUrl, sessionCookieName } from "@/lib/auth/cookies";
import { requireOwner } from "@/lib/auth/requireOwner";
import { clearCookie } from "@/lib/auth/responses";
import { logSignIn } from "@/lib/auth/signInLog";
import * as sessionRepo from "@/lib/repositories/sessionRepository";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Ends every active session, this one included, and clears this browser's cookie. */
export async function POST(request: Request) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { owner } = access;
  if (!owner.email) {
    return NextResponse.json(
      { error: "no_sessions", message: "Sign-in isn't configured, so there are no sessions." },
      { status: 409 },
    );
  }

  const count = await sessionRepo.revokeAllActive(
    readSignInConfig(process.env)?.owners ?? [owner.email],
    new Date(),
  );
  await logSignIn({
    kind: "sessions_revoked_all",
    detail: { count, keptCurrent: false },
    sessionId: owner.sessionId,
    ip: clientIp(request.headers, trustsProxy(process.env)),
    userAgent: userAgent(request.headers),
  });

  const secure = isSecureAppUrl(getAppUrl());
  const response = NextResponse.json({ success: true, count });
  clearCookie(response, sessionCookieName(secure), secure);
  return response;
}
