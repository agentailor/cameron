/**
 * Security headers for every response. Zero imports: the proxy sets them per request (the CSP
 * carries a fresh nonce) and next.config.ts sets the fixed ones on what the proxy skips.
 * Every choice is explained in docs/REQUEST_HARDENING.md.
 */

/** The same for every response, so they can be set at build time too. */
export const FIXED_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
};

/** Two years; no `includeSubDomains`, which would bind every other site on the owner's domain. */
export const HSTS_VALUE = "max-age=63072000";

/** The Scalar viewer at /api-docs loads its bundle from this CDN (docs/API.md). */
export const API_DOCS_SCRIPT_HOST = "https://cdn.jsdelivr.net";

/**
 * An exact version: without one the CDN serves whatever was published last, and the script runs on
 * Cameron's origin. Bumped by hand; Dependabot doesn't see it (docs/API.md).
 */
export const API_DOCS_SCRIPT_URL = `${API_DOCS_SCRIPT_HOST}/npm/@scalar/api-reference@1.87.1/dist/browser/standalone.js`;

/**
 * The policy for a response that is a stored file, not a page: an upload (`/api/files/<key>`)
 * or a server's icon (`/api/mcp-servers/<id>/icon`). Their bytes come from someone else (a
 * receipt, an MCP server's SVG), so opened in a tab nothing in them runs or loads. The routes
 * set it too, but the proxy's header is the one that reaches the browser.
 */
export const STORED_FILE_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

const STORED_FILE_PATHS = [/^\/api\/files\/[^/]+$/, /^\/api\/mcp-servers\/[^/]+\/icon$/];

export function servesStoredFile(pathname: string): boolean {
  return STORED_FILE_PATHS.some((path) => path.test(pathname));
}

export interface CspOptions {
  nonce: string;
  /** `next dev`: React needs eval for its error overlay. */
  dev: boolean;
  /** The app URL is https. */
  https: boolean;
  /** Origins a form may submit or redirect to besides Cameron (the sign-in provider). */
  formTargets?: string[];
  /** The looser policy for the /api-docs viewer. */
  apiDocs?: boolean;
}

export function contentSecurityPolicy(opts: CspOptions): string {
  const script = [
    "'self'",
    `'nonce-${opts.nonce}'`,
    "'strict-dynamic'",
    // Shiki highlights with a WebAssembly regex engine; this allows WebAssembly, not eval.
    "'wasm-unsafe-eval'",
    ...(opts.dev ? ["'unsafe-eval'"] : []),
  ];
  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    ["script-src", script],
    // React style attributes (charts, KaTeX, the editor) can't carry a nonce.
    ["style-src", ["'self'", "'unsafe-inline'", ...(opts.apiDocs ? [API_DOCS_SCRIPT_HOST] : [])]],
    ["img-src", ["'self'", "data:", "blob:"]],
    ["font-src", ["'self'", "data:", ...(opts.apiDocs ? [API_DOCS_SCRIPT_HOST] : [])]],
    ["connect-src", ["'self'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'none'"]],
    ["form-action", ["'self'", ...(opts.formTargets ?? [])]],
    ["frame-ancestors", ["'none'"]],
  ];
  const parts = directives.map(([name, values]) => `${name} ${values.join(" ")}`);
  if (opts.https) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}

/** A fresh, unguessable nonce: 16 random bytes, base64. */
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}
