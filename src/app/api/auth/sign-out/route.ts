import { getAppUrl } from "@/lib/config/app-url";
import { clientIp, userAgent } from "@/lib/auth/clientInfo";
import { trustsProxy } from "@/lib/auth/config";
import { isSecureAppUrl, sessionCookieName } from "@/lib/auth/cookies";
import { requireOwner } from "@/lib/auth/requireOwner";
import { clearCookie, redirectTo } from "@/lib/auth/responses";
import { logSignIn } from "@/lib/auth/signInLog";
import * as sessionRepo from "@/lib/repositories/sessionRepository";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Ends this session: revoked in the database, cookie cleared. A same-origin form POST. */
export async function POST(request: Request) {
  const appUrl = getAppUrl();
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(appUrl).origin) {
    return Response.json(
      { error: "forbidden", message: "Cross-origin sign-out." },
      { status: 403 },
    );
  }

  const access = await requireOwner();
  if (access.ok && access.owner.sessionId) {
    const revoked = await sessionRepo.revoke(access.owner.sessionId, new Date());
    if (revoked) {
      await logSignIn({
        kind: "sign_out",
        detail: {},
        sessionId: access.owner.sessionId,
        ip: clientIp(request.headers, trustsProxy(process.env)),
        userAgent: userAgent(request.headers),
      });
    }
  }

  const secure = isSecureAppUrl(appUrl);
  const response = redirectTo(appUrl, "/sign-in");
  clearCookie(response, sessionCookieName(secure), secure);
  return response;
}
