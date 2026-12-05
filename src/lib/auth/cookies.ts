/**
 * The session and sign-in-attempt cookies: names and attributes. Zero imports, so the proxy reads
 * it cheaply. docs/SIGN_IN.md ("Sessions").
 */

const SESSION = "cameron_session";
const ATTEMPT = "cameron_sign_in";
/** `__Host-`: the browser refuses it unless Secure, Path=/ and no Domain, so no subdomain sets it. */
const HOST_PREFIX = "__Host-";

/** 32 random bytes, base64url. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export const SESSION_COOKIE_NAMES = [`${HOST_PREFIX}${SESSION}`, SESSION] as const;

/** Secure (and `__Host-`) when Cameron is served over https. */
export function isSecureAppUrl(appUrl: string): boolean {
  return appUrl.startsWith("https://");
}

export function sessionCookieName(secure: boolean): string {
  return secure ? `${HOST_PREFIX}${SESSION}` : SESSION;
}

export function attemptCookieName(secure: boolean): string {
  return secure ? `${HOST_PREFIX}${ATTEMPT}` : ATTEMPT;
}

/** Shape only, no database: what the proxy checks. */
export function isWellFormedToken(value: string | undefined): value is string {
  return value !== undefined && TOKEN.test(value);
}

export interface CookieAttributes {
  httpOnly: true;
  sameSite: "lax";
  path: "/";
  secure: boolean;
  maxAge: number;
}

/** Lax, not Strict: the provider's redirect back to the callback is a cross-site navigation. */
export function cookieAttributes(secure: boolean, maxAgeSeconds: number): CookieAttributes {
  return {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    maxAge: Math.max(0, Math.floor(maxAgeSeconds)),
  };
}
