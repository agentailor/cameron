/**
 * What an MCP server says about itself when Cameron connects (`serverInfo` in its initialize
 * result: a display title, a description, a website and icons), cleaned up for the
 * Connections page. Pure and import-free: the fetching is in `serverIcon.ts`, the saving in
 * `recordIdentity.ts`.
 *
 * Everything here comes from the server, so it is untrusted: text is trimmed, stripped of
 * control characters and capped, and an icon is only fetched from the server's own site.
 */

/** The shape of MCP's `Implementation` that we read; extra fields are ignored. */
export interface ServerInfo {
  name?: unknown;
  title?: unknown;
  version?: unknown;
  description?: unknown;
  websiteUrl?: unknown;
  icons?: unknown;
}

export interface ServerIcon {
  src: string;
  mimeType?: string;
  sizes?: string[];
  theme?: "light" | "dark";
}

export interface ServerIdentityInfo {
  title: string | null;
  description: string | null;
  websiteUrl: string | null;
  version: string | null;
  icons: ServerIcon[];
}

export const MAX_TITLE_CHARS = 80;
export const MAX_DESCRIPTION_CHARS = 300;
/** Icons are small: anything bigger is refused rather than stored. */
export const MAX_ICON_BYTES = 64 * 1024;

// C0/C1 control characters and bidi overrides, which could make a title read as another.
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g;

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(UNSAFE_CHARS, " ").replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function cleanUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function cleanIcons(value: unknown): ServerIcon[] {
  if (!Array.isArray(value)) return [];
  const icons: ServerIcon[] = [];
  for (const raw of value.slice(0, 16)) {
    if (!raw || typeof raw !== "object") continue;
    const { src, mimeType, sizes, theme } = raw as Record<string, unknown>;
    if (typeof src !== "string" || !src) continue;
    icons.push({
      src,
      mimeType: typeof mimeType === "string" ? mimeType : undefined,
      sizes: Array.isArray(sizes) ? sizes.filter((s): s is string => typeof s === "string") : [],
      theme: theme === "light" || theme === "dark" ? theme : undefined,
    });
  }
  return icons;
}

export function identityFromServerInfo(info: ServerInfo | undefined | null): ServerIdentityInfo {
  return {
    title: cleanText(info?.title, MAX_TITLE_CHARS),
    description: cleanText(info?.description, MAX_DESCRIPTION_CHARS),
    websiteUrl: cleanUrl(info?.websiteUrl),
    version: cleanText(info?.version, 40),
    icons: cleanIcons(info?.icons),
  };
}

/** The largest declared size of an icon, `any` (scalable) counting as the largest. */
function iconSize(icon: ServerIcon): number {
  let best = 0;
  for (const size of icon.sizes ?? []) {
    if (size === "any") return Number.MAX_SAFE_INTEGER;
    const match = /^(\d+)x(\d+)$/.exec(size);
    if (match) best = Math.max(best, Number(match[1]));
  }
  return best;
}

/**
 * The icons to try, best first: for the light page (a dark-theme icon last), then the
 * largest. Cameron's paper background is light, so a dark-theme icon is a last resort.
 */
export function rankIcons(icons: ServerIcon[]): ServerIcon[] {
  return [...icons].sort((a, b) => {
    const dark = Number(a.theme === "dark") - Number(b.theme === "dark");
    return dark !== 0 ? dark : iconSize(b) - iconSize(a);
  });
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
// Second-level labels that are a registry, not a site: `example.co.uk` is the site.
const REGISTRY_LABELS = new Set(["co", "com", "net", "org", "gov", "ac", "edu", "ne", "or"]);

/**
 * The site a host belongs to (`api.example.com` → `example.com`). An approximation of the
 * registrable domain, without the public suffix list: two labels, three under a two-letter
 * country code with a registry label (`co.uk`). IP addresses and single labels are their own site.
 */
export function siteOf(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (IPV4.test(host) || host.includes(":") || !host.includes(".")) return host;
  const labels = host.split(".");
  const tld = labels[labels.length - 1];
  const second = labels[labels.length - 2];
  const keep = tld.length === 2 && REGISTRY_LABELS.has(second) && labels.length > 2 ? 3 : 2;
  return labels.slice(-keep).join(".");
}

/**
 * Whether Cameron may fetch an icon or page from `candidate` for a server at `serverUrl`:
 * https only, on the server's own site. The server is the one the owner chose to connect;
 * anything it names elsewhere (another site, a private address, plain http) is never fetched.
 * A stdio server has no site, so only inline (`data:`) icons are used for it.
 */
export function mayFetchFor(candidate: string, serverUrl: string | null): boolean {
  if (!serverUrl) return false;
  try {
    const target = new URL(candidate);
    const server = new URL(serverUrl);
    if (target.protocol !== "https:" || target.username || target.password) return false;
    return siteOf(target.hostname) === siteOf(server.hostname);
  } catch {
    return false;
  }
}

export type IconType =
  "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/x-icon" | "image/svg+xml";

/** The icon's real type from its bytes, or null when they are not an image we serve. */
export function sniffIcon(bytes: Uint8Array): IconType | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes.length > 12) {
    const webp = String.fromCharCode(...bytes.slice(8, 12));
    if (webp === "WEBP") return "image/webp";
  }
  if (starts(0x00, 0x00, 0x01, 0x00)) return "image/x-icon";
  const head = new TextDecoder("utf-8", { fatal: false })
    .decode(bytes.slice(0, 1024))
    .replace(/^﻿/, "")
    .trimStart()
    .toLowerCase();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) {
    return "image/svg+xml";
  }
  return null;
}

/** Decodes a `data:image/...;base64,` icon. Other data URLs are refused. */
export function decodeDataIcon(src: string): Uint8Array | null {
  const match = /^data:image\/[a-z0-9.+-]+(?:;[a-z0-9=-]+)*?(;base64)?,([\s\S]*)$/i.exec(src);
  if (!match) return null;
  try {
    const bytes = match[1]
      ? Buffer.from(match[2], "base64")
      : Buffer.from(decodeURIComponent(match[2]), "utf8");
    return new Uint8Array(bytes);
  } catch {
    return null;
  }
}

/**
 * Icon links in a page's `<head>`, best first (`apple-touch-icon` is usually the largest),
 * resolved against the page's URL. Regex over a capped prefix: enough for `<link>` tags.
 */
export function iconLinksIn(html: string, pageUrl: string): string[] {
  const found: { href: string; rank: number }[] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1]?.toLowerCase() ?? "";
    const href = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
    if (!href) continue;
    const rank = rel.includes("apple-touch-icon") ? 0 : /\bicon\b/.test(rel) ? 1 : -1;
    if (rank < 0) continue;
    try {
      found.push({ href: new URL(href.replace(/&amp;/g, "&"), pageUrl).toString(), rank });
    } catch {
      // An unparseable href is skipped.
    }
  }
  return found.sort((a, b) => a.rank - b.rank).map((f) => f.href);
}

/** A short, stable fingerprint, so an unchanged server writes nothing. */
export function fingerprint(value: unknown): string {
  const text = JSON.stringify(value);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
