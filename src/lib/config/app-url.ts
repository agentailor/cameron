/**
 * Cameron's public URL, read from the server's environment on every call, never at build or
 * module load. See docs/APP_URL.md.
 */

/** The port `pnpm dev` serves on (package.json). */
const DEV_PORT = 3100;

export const APP_URL_ENV = "CAMERON_APP_URL";
/** The old name. A computed key, so Next.js can't inline its build-time value. */
export const LEGACY_APP_URL_ENV = ["NEXT_PUBLIC", "APP_URL"].join("_");

// On globalThis: each route bundle has its own copy of this module.
const WARNED = Symbol.for("cameron.appUrl.warned");
type Warned = Set<string>;

function warnOnce(key: string, message: string): void {
  const store = globalThis as { [WARNED]?: Warned };
  const warned = (store[WARNED] ??= new Set());
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(message);
}

function invalid(name: string, raw: string, why: string): Error {
  return new Error(
    `${name} must be the address you open Cameron at, such as https://cameron.example.com ` +
      `(${why}; got "${raw}").`,
  );
}

function isLoopback(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "[::1]" ||
    /^127\.\d+\.\d+\.\d+$/.test(hostname)
  );
}

/**
 * Validates and normalizes an app URL: an absolute http(s) origin, nothing after the host but an
 * optional trailing slash. Returns the origin, with no trailing slash.
 * @throws Error naming `name` if the value isn't one.
 */
export function parseAppUrl(raw: string, name: string = APP_URL_ENV): string {
  const value = raw.trim();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw invalid(name, raw, "not an absolute URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw invalid(name, raw, "it must start with http:// or https://");
  }
  if (url.username || url.password) throw invalid(name, raw, "no user or password");
  if (url.pathname !== "/") throw invalid(name, raw, "no path after the host");
  if (url.search || url.hash || /[?#]/.test(value)) {
    throw invalid(name, raw, "no query or fragment");
  }
  return url.origin;
}

/**
 * Cameron's public URL: `CAMERON_APP_URL`, else the deprecated `NEXT_PUBLIC_APP_URL` (with a
 * one-time warning), else `http://localhost:$PORT` in development.
 * @throws Error if the value is invalid, or unset outside development.
 */
export function getAppUrl(): string {
  const env = process.env;
  let name = APP_URL_ENV;
  let raw = env[APP_URL_ENV];
  if (!raw) {
    const legacy = env[LEGACY_APP_URL_ENV];
    if (legacy) {
      warnOnce(
        "legacy",
        `${LEGACY_APP_URL_ENV} is deprecated: rename it to ${APP_URL_ENV}. ` +
          `It still works for now. See docs/APP_URL.md.`,
      );
      name = LEGACY_APP_URL_ENV;
      raw = legacy;
    }
  }

  if (raw) {
    const appUrl = parseAppUrl(raw, name);
    const { protocol, hostname } = new URL(appUrl);
    if (env.NODE_ENV === "production" && protocol === "http:" && !isLoopback(hostname)) {
      warnOnce(
        `http:${appUrl}`,
        `${name} is ${appUrl}: plain http on a non-local host. Use https in production.`,
      );
    }
    return appUrl;
  }

  if (env.NODE_ENV === "development") {
    return `http://localhost:${env.PORT || DEV_PORT}`;
  }

  throw new Error(
    `${APP_URL_ENV} is required in production. Set it to the address you open Cameron at ` +
      `(e.g. https://cameron.example.com).`,
  );
}

/** The app URL, or why there is none: for pages and logs that must not throw. */
export function readAppUrl(): { url: string } | { problem: string } {
  try {
    return { url: getAppUrl() };
  } catch (error) {
    return { problem: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * The one OAuth redirect URI for every MCP server; the sign-in's `state` says which server it is.
 * Owners paste it into their OAuth client, so it must not depend on anything but the app URL.
 */
export function oauthCallbackUrl(): string {
  return `${getAppUrl()}/api/mcp/oauth/callback`;
}
