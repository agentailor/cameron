/**
 * The real check: every route handler and server page calls it, and it reads the session from the
 * database. The proxy only checks that a cookie is there. docs/SIGN_IN.md.
 */
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { getAppUrl } from "@/lib/config/app-url";
import * as sessionRepo from "@/lib/repositories/sessionRepository";
import { readSignInConfig, signInMode } from "./config";
import { isSecureAppUrl, isWellFormedToken, sessionCookieName } from "./cookies";
import { isLoopbackHost } from "./clientInfo";
import { isOwner } from "./owner";
import { hashSessionToken, sessionState, shouldTouch } from "./session";

export interface Owner {
  /** null for the local owner (development without sign-in). */
  email: string | null;
  sessionId: string | null;
  local: boolean;
}

export type OwnerCheck = { ok: true; owner: Owner } | { ok: false; response: NextResponse<never> };

const LOCAL_OWNER: Owner = { email: null, sessionId: null, local: true };

/** The signed-in owner, or null. Cached per request, so a layout and its page look up once. */
export const currentOwner = cache(async (): Promise<Owner | null> => {
  // Read first, in every mode: it makes the caller dynamic, so no page is prerendered as a redirect.
  const requestHeaders = await headers();
  const env = process.env;
  const mode = signInMode(env);
  if (mode === "local") return isLoopbackHost(requestHeaders.get("host")) ? LOCAL_OWNER : null;
  const cfg = readSignInConfig(env);
  if (mode !== "oidc" || !cfg) return null;

  const token = (await cookies()).get(sessionCookieName(isSecureAppUrl(getAppUrl())))?.value;
  if (!isWellFormedToken(token)) return null;
  const session = await sessionRepo.findByTokenHash(hashSessionToken(token));
  if (!session) return null;

  const now = new Date();
  if (sessionState(session, now) !== "active") return null;
  if (!isOwner(session.ownerEmail, cfg.owners)) return null;
  if (shouldTouch(session.lastSeenAt, now)) {
    await sessionRepo.touch(session.id, now).catch((error) => {
      console.error("[sign-in] Could not record session activity:", error);
    });
  }
  return { email: session.ownerEmail, sessionId: session.id, local: false };
});

export function unauthorized(): NextResponse<never> {
  // Typed `never` so any handler's declared response type accepts it.
  return NextResponse.json(
    { error: "unauthorized", message: "Sign in to Cameron first." },
    { status: 401 },
  ) as NextResponse<never>;
}

/** For route handlers: `const access = await requireOwner(); if (!access.ok) return access.response;` */
export async function requireOwner(): Promise<OwnerCheck> {
  const owner = await currentOwner();
  return owner ? { ok: true, owner } : { ok: false, response: unauthorized() };
}

/** For server layouts and pages: sends anyone but the owner to /sign-in. */
export async function requireOwnerPage(): Promise<Owner> {
  const owner = await currentOwner();
  if (!owner) redirect("/sign-in");
  return owner;
}
