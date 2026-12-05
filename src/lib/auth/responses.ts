import { NextResponse } from "next/server";
import { cookieAttributes } from "./cookies";

/** Why /sign-in is shown again; the page words each one. */
export type SignInError = "refused" | "failed" | "rate_limited";

/** 303, so a POST is followed by a GET. Always to an absolute URL on the app's own origin. */
export function redirectTo(appUrl: string, path: string): NextResponse {
  return NextResponse.redirect(new URL(path, appUrl), 303);
}

export function backToSignIn(appUrl: string, error: SignInError): NextResponse {
  return redirectTo(appUrl, `/sign-in?error=${error}`);
}

export function clearCookie(response: NextResponse, name: string, secure: boolean): void {
  response.cookies.set(name, "", cookieAttributes(secure, 0));
}
