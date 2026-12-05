import { getAppUrl } from "@/lib/config/app-url";
import { ATTEMPT_MAX_AGE_SECONDS, encodeAttempt, safeReturnTo } from "@/lib/auth/attempt";
import { clientIp, rateKey, userAgent } from "@/lib/auth/clientInfo";
import { readSignInConfig, trustsProxy } from "@/lib/auth/config";
import { attemptCookieName, cookieAttributes, isSecureAppUrl } from "@/lib/auth/cookies";
import { CALLBACK_PATH, startSignIn } from "@/lib/auth/oidc";
import { signInLimiter } from "@/lib/auth/rateLimit";
import { backToSignIn, redirectTo } from "@/lib/auth/responses";
import { logSignIn } from "@/lib/auth/signInLog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Starts a sign-in: a new attempt cookie, then the provider. A form POST from /sign-in. */
export async function POST(request: Request) {
  const appUrl = getAppUrl();
  const cfg = readSignInConfig(process.env);
  if (!cfg) return redirectTo(appUrl, "/sign-in");

  const ip = clientIp(request.headers, trustsProxy(process.env));
  const limit = signInLimiter().start(rateKey(ip), Date.now());
  if (!limit.ok) {
    if (limit.firstRefusal) {
      await logSignIn({
        kind: "sign_in_refused",
        detail: { reason: "rate_limited" },
        ip,
        userAgent: userAgent(request.headers),
      });
    }
    return backToSignIn(appUrl, "rate_limited");
  }

  const form = await request.formData().catch(() => null);
  const next = form?.get("next");
  const returnTo = safeReturnTo(typeof next === "string" ? next : null);

  let started;
  try {
    started = await startSignIn(cfg, `${appUrl}${CALLBACK_PATH}`);
  } catch (error) {
    console.error("[sign-in] Could not reach the OpenID Connect provider:", error);
    await logSignIn({
      kind: "sign_in_failed",
      detail: { error: "discovery_failed" },
      ip,
      userAgent: userAgent(request.headers),
    });
    return backToSignIn(appUrl, "failed");
  }

  const secure = isSecureAppUrl(appUrl);
  const response = redirectTo(appUrl, started.url.href);
  response.cookies.set(
    attemptCookieName(secure),
    encodeAttempt({
      state: started.state,
      nonce: started.nonce,
      verifier: started.verifier,
      returnTo,
      startedAt: Date.now(),
    }),
    cookieAttributes(secure, ATTEMPT_MAX_AGE_SECONDS),
  );
  return response;
}
