import { NextResponse, type NextRequest } from "next/server";
import { readSignInConfig, signInMode } from "@/lib/auth/config";
import { SESSION_COOKIE_NAMES, isWellFormedToken } from "@/lib/auth/cookies";
import { readAppUrl } from "@/lib/config/app-url";
import {
  FIXED_SECURITY_HEADERS,
  HSTS_VALUE,
  STORED_FILE_CSP,
  contentSecurityPolicy,
  newNonce,
  servesStoredFile,
} from "@/lib/security/headers";
import { CROSS_ORIGIN_REFUSED, checkSameOrigin, needsSameOrigin } from "@/lib/security/sameOrigin";

/**
 * The cheap first layer: no session cookie, no app. It never reads the database; every route
 * handler and server page checks the session itself (`requireOwner`). It also refuses a
 * cross-origin request that changes something and sets the security headers.
 * docs/SIGN_IN.md, docs/REQUEST_HARDENING.md.
 */

/** Reachable without a session, each for its own reason (docs/SIGN_IN.md, "What stays open"). */
export const PUBLIC_PATHS = [
  "/sign-in",
  "/api/auth/sign-in",
  "/api/auth/callback",
  "/api/health",
  "/api/mcp/oauth/callback",
] as const;

/**
 * Paths whose unsafe requests may come from another site. Empty: the provider's and an MCP
 * server's callbacks are GET, and the sign-in form posts from /sign-in itself
 * (docs/REQUEST_HARDENING.md#same-origin-api).
 */
export const CROSS_ORIGIN_PATHS: readonly string[] = [];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p);
}

export function hasSessionCookie(request: NextRequest): boolean {
  return SESSION_COOKIE_NAMES.some((name) => isWellFormedToken(request.cookies.get(name)?.value));
}

const isApi = (pathname: string) => pathname === "/api" || pathname.startsWith("/api/");

function appOrigin(): string | null {
  const appUrl = readAppUrl();
  return "url" in appUrl ? appUrl.url : null;
}

/** Every response, the proxy's own refusals included, gets the security headers. */
function secure(response: NextResponse, csp: string, https: boolean): NextResponse {
  for (const [name, value] of Object.entries(FIXED_SECURITY_HEADERS)) {
    response.headers.set(name, value);
  }
  response.headers.set("Content-Security-Policy", csp);
  if (https) response.headers.set("Strict-Transport-Security", HSTS_VALUE);
  return response;
}

export function proxy(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;
  const origin = appOrigin();
  const https = origin?.startsWith("https:") ?? false;
  const nonce = newNonce();
  const issuer = readSignInConfig(process.env)?.issuer.origin;
  const csp = servesStoredFile(pathname)
    ? STORED_FILE_CSP
    : contentSecurityPolicy({
        nonce,
        dev: process.env.NODE_ENV === "development",
        https,
        formTargets: issuer ? [issuer] : [],
        apiDocs: pathname === "/api-docs",
      });
  const done = (response: NextResponse) => secure(response, csp, https);

  if (
    isApi(pathname) &&
    !CROSS_ORIGIN_PATHS.includes(pathname) &&
    needsSameOrigin(request.method, pathname, searchParams) &&
    !checkSameOrigin(request.headers, origin).ok
  ) {
    return done(NextResponse.json(CROSS_ORIGIN_REFUSED, { status: 403 }));
  }

  if (
    !isPublicPath(pathname) &&
    !hasSessionCookie(request) &&
    // Development without sign-in: requireOwner admits this machine only.
    signInMode(process.env) !== "local"
  ) {
    if (isApi(pathname)) {
      return done(
        NextResponse.json(
          { error: "unauthorized", message: "Sign in to Cameron first." },
          { status: 401 },
        ),
      );
    }
    const signIn = new URL("/sign-in", origin ?? request.url);
    if (pathname !== "/") signIn.searchParams.set("next", `${pathname}${search}`);
    return done(NextResponse.redirect(signIn));
  }

  // Next reads the nonce from the request's CSP and puts it on its own scripts.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  return done(NextResponse.next({ request: { headers: requestHeaders } }));
}

export const config = {
  // Everything but build assets and public files with an extension. The extension rule skips
  // /api/, so an uploaded /api/files/<key>.png still passes through this layer.
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|(?!api/).*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
