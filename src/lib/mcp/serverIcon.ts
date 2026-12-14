import {
  MAX_ICON_BYTES,
  decodeDataIcon,
  iconLinksIn,
  mayFetchFor,
  rankIcons,
  siteOf,
  sniffIcon,
  type IconType,
  type ServerIdentityInfo,
} from "./serverIdentity";

/**
 * Finds a picture for a server: the icons it declares first, then its site's own icon (the
 * `<link rel="icon">` of its website or its site's home page, then `/favicon.ico`). Every
 * fetch is https, on the server's own site (each redirect checked again), without
 * credentials, time-limited and size-capped; the bytes must really be an image.
 */

export interface FoundIcon {
  type: IconType;
  bytes: Uint8Array;
  /** Where it came from: declared by the server, or the site's favicon. */
  source: "server" | "favicon";
}

const FETCH_TIMEOUT_MS = 5_000;
const MAX_REDIRECTS = 3;
const MAX_PAGE_BYTES = 256 * 1024;

type Fetch = typeof fetch;

async function readCapped(response: Response, max: number): Promise<Uint8Array | null> {
  const length = Number(response.headers.get("content-length"));
  if (length > max) return null;
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** GETs `url` within the server's site, following redirects only while they stay there. */
async function fetchWithin(
  url: string,
  serverUrl: string,
  max: number,
  fetchImpl: Fetch,
): Promise<Uint8Array | null> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!mayFetchFor(current, serverUrl)) return null;
    const response = await fetchImpl(current, {
      redirect: "manual",
      credentials: "omit",
      headers: { Accept: "image/*,text/html;q=0.8" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (!location) return null;
      current = new URL(location, current).toString();
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    return readCapped(response, max);
  }
  return null;
}

async function tryIcon(
  src: string,
  serverUrl: string | null,
  fetchImpl: Fetch,
): Promise<{ type: IconType; bytes: Uint8Array } | null> {
  const bytes = src.startsWith("data:")
    ? decodeDataIcon(src)
    : serverUrl
      ? await fetchWithin(src, serverUrl, MAX_ICON_BYTES, fetchImpl).catch(() => null)
      : null;
  if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_ICON_BYTES) return null;
  const type = sniffIcon(bytes);
  return type ? { type, bytes } : null;
}

/** The pages whose icon stands for the server: its website, then its site's home page. */
export function faviconPages(serverUrl: string, websiteUrl: string | null): string[] {
  const pages: string[] = [];
  if (websiteUrl && mayFetchFor(websiteUrl, serverUrl)) pages.push(new URL(websiteUrl).origin);
  try {
    const host = new URL(serverUrl).hostname;
    pages.push(`https://${siteOf(host)}`);
    // The server's own host too: some sites serve their icon only there.
    if (siteOf(host) !== host) pages.push(`https://${host}`);
  } catch {
    // No usable URL: no favicon.
  }
  return [...new Set(pages)];
}

export async function findServerIcon(
  identity: ServerIdentityInfo,
  serverUrl: string | null,
  fetchImpl: Fetch = fetch,
): Promise<FoundIcon | null> {
  for (const icon of rankIcons(identity.icons)) {
    const found = await tryIcon(icon.src, serverUrl, fetchImpl);
    if (found) return { ...found, source: "server" };
  }
  if (!serverUrl) return null;

  for (const page of faviconPages(serverUrl, identity.websiteUrl)) {
    const html = await fetchWithin(page, serverUrl, MAX_PAGE_BYTES, fetchImpl).catch(() => null);
    const links = html ? iconLinksIn(new TextDecoder().decode(html), page) : [];
    for (const href of [...links, new URL("/favicon.ico", page).toString()]) {
      const found = await tryIcon(href, serverUrl, fetchImpl);
      if (found) return { ...found, source: "favicon" };
    }
  }
  return null;
}
