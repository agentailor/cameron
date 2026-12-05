/**
 * The client's address and user agent, for the log and the rate limit. Route handlers don't see
 * the socket, so the address comes only from a proxy the owner says to trust. docs/SIGN_IN.md.
 */
import { isIP } from "node:net";

export const GLOBAL_RATE_KEY = "global";

/**
 * The right-most X-Forwarded-For entry: the address the trusted proxy saw. Entries to its left
 * were sent by the client and prove nothing. Null unless trusted.
 */
export function clientIp(headers: Headers, trustProxy: boolean): string | null {
  if (!trustProxy) return null;
  const forwarded = headers.get("x-forwarded-for");
  if (!forwarded) return null;
  const last = forwarded.split(",").at(-1)?.trim() ?? "";
  return isIP(last) ? last : null;
}

export function rateKey(ip: string | null): string {
  return ip ?? GLOBAL_RATE_KEY;
}

export function userAgent(headers: Headers): string | null {
  return headers.get("user-agent") || null;
}

/** The Host header names this machine: what dev without sign-in serves, and nothing else. */
export function isLoopbackHost(host: string | null): boolean {
  if (!host) return false;
  const hostname = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0];
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "[::1]" ||
    /^127\.\d+\.\d+\.\d+$/.test(hostname)
  );
}
