/**
 * Owner sign-in settings, read from the environment. Zero imports: the proxy and the startup check
 * both read it. See docs/SIGN_IN.md.
 */

type Env = Record<string, string | undefined>;

export const OIDC_ISSUER_ENV = "CAMERON_OIDC_ISSUER";
export const OIDC_CLIENT_ID_ENV = "CAMERON_OIDC_CLIENT_ID";
export const OIDC_CLIENT_SECRET_ENV = "CAMERON_OIDC_CLIENT_SECRET";
export const OIDC_DISPLAY_NAME_ENV = "CAMERON_OIDC_DISPLAY_NAME";
export const OWNERS_ENV = "CAMERON_OWNERS";
export const TRUST_PROXY_ENV = "CAMERON_TRUST_PROXY";

/** Every variable that turns sign-in on; any one set means sign-in is meant to be on. */
const SIGN_IN_VARIABLES = [
  OIDC_ISSUER_ENV,
  OIDC_CLIENT_ID_ENV,
  OIDC_CLIENT_SECRET_ENV,
  OWNERS_ENV,
] as const;

export interface SignInConfig {
  issuer: URL;
  clientId: string;
  clientSecret: string;
  displayName: string;
  /** Lowercased. */
  owners: string[];
}

export interface SignInProblem {
  variable: string;
  message: string;
}

/** Deliberately loose: one @, something on each side, a dot in the domain, no spaces. */
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

function isLoopback(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "[::1]" ||
    /^127\.\d+\.\d+\.\d+$/.test(hostname)
  );
}

/** `CAMERON_OWNERS` split on commas, trimmed and lowercased; empty entries dropped. */
export function parseOwners(raw: string | undefined): { owners: string[]; invalid: string[] } {
  const entries = (raw ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const owners = [...new Set(entries.filter((e) => EMAIL.test(e)))];
  return { owners, invalid: entries.filter((e) => !EMAIL.test(e)) };
}

/** https, or http on this machine only (a local test provider). */
export function parseIssuer(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.protocol === "https:") return url;
  if (url.protocol === "http:" && isLoopback(url.hostname)) return url;
  return null;
}

/** Every problem with the sign-in settings, all at once. Empty means sign-in can run. */
export function findSignInProblems(env: Env): SignInProblem[] {
  const problems: SignInProblem[] = [];
  const issuer = env[OIDC_ISSUER_ENV]?.trim();
  if (!issuer) {
    problems.push({
      variable: OIDC_ISSUER_ENV,
      message: "is not set. Set it to your OpenID Connect provider's issuer URL.",
    });
  } else if (!parseIssuer(issuer)) {
    problems.push({
      variable: OIDC_ISSUER_ENV,
      message: `must be an https URL with no query (http only on localhost); got "${issuer}".`,
    });
  }
  for (const variable of [OIDC_CLIENT_ID_ENV, OIDC_CLIENT_SECRET_ENV]) {
    if (!env[variable]?.trim()) {
      problems.push({ variable, message: "is not set. Copy it from your OIDC client." });
    }
  }
  const { owners, invalid } = parseOwners(env[OWNERS_ENV]);
  if (invalid.length > 0) {
    problems.push({
      variable: OWNERS_ENV,
      message: `has ${invalid.length} entr${invalid.length === 1 ? "y" : "ies"} that isn't an email address. List emails separated by commas.`,
    });
  } else if (owners.length === 0) {
    problems.push({
      variable: OWNERS_ENV,
      message: "is not set. List the owner's email address (several: separated by commas).",
    });
  }
  return problems;
}

/** The sign-in settings, or null when any is missing or invalid. */
export function readSignInConfig(env: Env): SignInConfig | null {
  if (findSignInProblems(env).length > 0) return null;
  const issuer = parseIssuer(env[OIDC_ISSUER_ENV]!)!;
  return {
    issuer,
    clientId: env[OIDC_CLIENT_ID_ENV]!.trim(),
    clientSecret: env[OIDC_CLIENT_SECRET_ENV]!.trim(),
    displayName: env[OIDC_DISPLAY_NAME_ENV]?.trim() || issuer.hostname,
    owners: parseOwners(env[OWNERS_ENV]).owners,
  };
}

/**
 * - `oidc`: the owner signs in.
 * - `local`: development with no sign-in settings at all; this machine is the owner.
 * - `misconfigured`: sign-in is required but can't run. Nothing is served.
 */
export type SignInMode = "oidc" | "local" | "misconfigured";

export function signInMode(env: Env): SignInMode {
  if (findSignInProblems(env).length === 0) return "oidc";
  const anySet = SIGN_IN_VARIABLES.some((v) => env[v]?.trim());
  return env.NODE_ENV === "development" && !anySet ? "local" : "misconfigured";
}

/** Whether a proxy in front of Cameron sets X-Forwarded-For. */
export function trustsProxy(env: Env): boolean {
  return env[TRUST_PROXY_ENV]?.trim().toLowerCase() === "true";
}
