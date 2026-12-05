/**
 * A session that ends while a tab is open: the first `/api` 401 sends the owner to /sign-in,
 * back to this page after. Browser only; installed once by the app's providers. docs/SIGN_IN.md.
 */

export const SESSION_CHECK_PATH = "/api/auth/session";

/** A 401 from Cameron's own API: the session is gone (every /api 401 means that). */
export function isSessionExpired(status: number, url: string, origin: string): boolean {
  if (status !== 401) return false;
  let target: URL;
  try {
    target = new URL(url, origin);
  } catch {
    return false;
  }
  return target.origin === origin && /^\/api(\/|$)/.test(target.pathname);
}

/** /sign-in, with this page as where to come back to. */
export function signInHref(pathname: string, search: string): string {
  if (pathname === "/" && !search) return "/sign-in";
  return `/sign-in?next=${encodeURIComponent(`${pathname}${search}`)}`;
}

let redirecting = false;

function goToSignIn(): void {
  if (redirecting || window.location.pathname === "/sign-in") return;
  redirecting = true;
  window.location.assign(signInHref(window.location.pathname, window.location.search));
}

const INSTALLED = Symbol.for("cameron.sessionExpiry");

/** Wraps `fetch` once, so every caller (React Query, src/services, components) is covered. */
export function installSessionExpiryHandler(): void {
  const w = window as typeof window & { [INSTALLED]?: true };
  if (w[INSTALLED]) return;
  w[INSTALLED] = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const response = await original(input, init);
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (isSessionExpired(response.status, url, window.location.origin)) goToSignIn();
    return response;
  };
}

/**
 * An EventSource can't read a status code: after its connection fails, ask the server whether
 * the session still holds. A 401 there redirects through the wrapped fetch.
 */
export async function checkSessionAfterStreamError(): Promise<void> {
  await fetch(SESSION_CHECK_PATH, { cache: "no-store" }).catch(() => {});
}
