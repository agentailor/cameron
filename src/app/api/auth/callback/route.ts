import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { getAppUrl } from "@/lib/config/app-url";
import { decodeAttempt } from "@/lib/auth/attempt";
import { clientIp, rateKey, userAgent } from "@/lib/auth/clientInfo";
import { readSignInConfig, trustsProxy } from "@/lib/auth/config";
import {
  attemptCookieName,
  cookieAttributes,
  isSecureAppUrl,
  sessionCookieName,
} from "@/lib/auth/cookies";
import { CALLBACK_PATH, classifyCallbackError, finishSignIn } from "@/lib/auth/oidc";
import { matchOwner } from "@/lib/auth/owner";
import { signInLimiter } from "@/lib/auth/rateLimit";
import { backToSignIn, clearCookie, redirectTo, type SignInError } from "@/lib/auth/responses";
import {
  SESSION_MAX_AGE_MS,
  expiresAtFor,
  hashSessionToken,
  newSessionToken,
} from "@/lib/auth/session";
import { logSignIn } from "@/lib/auth/signInLog";
import * as sessionRepo from "@/lib/repositories/sessionRepository";
import type { SecurityEventInput } from "@/lib/security/events";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Outcome = Extract<
  SecurityEventInput,
  { kind: "sign_in_refused" | "sign_in_failed" }
>["detail"];

/** The provider's redirect back: checks the attempt, the ID token and the owner list. */
export async function GET(request: Request) {
  const appUrl = getAppUrl();
  const cfg = readSignInConfig(process.env);
  if (!cfg) return redirectTo(appUrl, "/sign-in");

  const now = Date.now();
  const secure = isSecureAppUrl(appUrl);
  const ip = clientIp(request.headers, trustsProxy(process.env));
  const ua = userAgent(request.headers);
  const key = rateKey(ip);
  const limiter = signInLimiter();
  const attemptCookie = attemptCookieName(secure);

  const finish = (response: NextResponse) => {
    clearCookie(response, attemptCookie, secure);
    return response;
  };
  const refuse = async (detail: Outcome, error: SignInError) => {
    limiter.fail(key, now);
    await logSignIn(
      "reason" in detail
        ? { kind: "sign_in_refused", detail, ip, userAgent: ua }
        : { kind: "sign_in_failed", detail, ip, userAgent: ua },
    );
    return finish(backToSignIn(appUrl, error));
  };

  const limit = limiter.check(key, now);
  if (!limit.ok) {
    if (limit.firstRefusal) {
      await logSignIn({
        kind: "sign_in_refused",
        detail: { reason: "rate_limited" },
        ip,
        userAgent: ua,
      });
    }
    return finish(backToSignIn(appUrl, "rate_limited"));
  }

  const query = new URL(request.url).search;
  const attempt = decodeAttempt((await cookies()).get(attemptCookie)?.value, now);
  const state = new URLSearchParams(query).get("state");
  if (!attempt || !state || state !== attempt.state) {
    return refuse({ reason: "invalid_state" }, "failed");
  }

  // The registered redirect URI, not request.url: behind a proxy the request sees its own address.
  const callbackUrl = new URL(`${appUrl}${CALLBACK_PATH}${query}`);
  let claims: Record<string, unknown>;
  try {
    claims = await finishSignIn(cfg, callbackUrl, attempt);
  } catch (error) {
    const failure = classifyCallbackError(error);
    if (failure.kind === "failed") console.error("[sign-in] Callback failed:", error);
    return refuse(
      failure.kind === "refused" ? { reason: failure.reason } : { error: failure.error },
      "failed",
    );
  }

  const match = matchOwner(claims, cfg.owners);
  if (!match.ok) return refuse({ reason: match.reason }, "refused");

  const token = newSessionToken();
  const createdAt = new Date(now);
  const session = await sessionRepo.create({
    tokenHash: hashSessionToken(token),
    ownerEmail: match.email,
    createdAt,
    expiresAt: expiresAtFor(createdAt),
    ip,
    userAgent: ua,
  });
  limiter.succeed(key);
  await logSignIn({ kind: "sign_in", detail: {}, sessionId: session.id, ip, userAgent: ua });

  const response = finish(redirectTo(appUrl, attempt.returnTo));
  response.cookies.set(
    sessionCookieName(secure),
    token,
    cookieAttributes(secure, SESSION_MAX_AGE_MS / 1000),
  );
  return response;
}
