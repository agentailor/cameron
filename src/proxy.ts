import { NextResponse, type NextRequest } from "next/server";
import { signInMode } from "@/lib/auth/config";
import { SESSION_COOKIE_NAMES, isWellFormedToken } from "@/lib/auth/cookies";
import { readAppUrl } from "@/lib/config/app-url";

/**
 * The cheap first layer: no session cookie, no app. It never reads the database; every route
 * handler and server page checks the session itself (`requireOwner`). docs/SIGN_IN.md.
 */

/** Reachable without a session, each for its own reason (docs/SIGN_IN.md, "What stays open"). */
export const PUBLIC_PATHS = [
  "/sign-in",
  "/api/auth/sign-in",
  "/api/auth/callback",
  "/api/health",
  "/api/mcp/oauth/callback",
] as const;

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p);
}

export function hasSessionCookie(request: NextRequest): boolean {
  return SESSION_COOKIE_NAMES.some((name) => isWellFormedToken(request.cookies.get(name)?.value));
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (isPublicPath(pathname) || hasSessionCookie(request)) return NextResponse.next();
  // Development without sign-in: requireOwner admits this machine only.
  if (signInMode(process.env) === "local") return NextResponse.next();

  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: "unauthorized", message: "Sign in to Cameron first." },
      { status: 401 },
    );
  }
  const appUrl = readAppUrl();
  const signIn = new URL("/sign-in", "url" in appUrl ? appUrl.url : request.url);
  if (pathname !== "/") signIn.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(signIn);
}

export const config = {
  // Everything but build assets and public files with an extension. The extension rule skips
  // /api/, so an uploaded /api/files/<key>.png still passes through this layer.
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|(?!api/).*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
