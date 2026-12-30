/**
 * The same-origin rule for `/api`: a request that changes something must come from Cameron's own
 * pages. Zero imports, read by the proxy. docs/REQUEST_HARDENING.md#same-origin-api.
 */

const SAFE_METHODS = new Set(["GET", "HEAD"]);

/** The chat stream resumes the approval gate on a GET when it carries these. */
export const STREAM_PATH = "/api/agent/stream";
const STREAM_RESUME_PARAMS = ["decisions", "answers", "questions"] as const;

/** Whether this request must pass {@link checkSameOrigin}. */
export function needsSameOrigin(
  method: string,
  pathname: string,
  search: URLSearchParams,
): boolean {
  if (!SAFE_METHODS.has(method.toUpperCase())) return true;
  return pathname === STREAM_PATH && STREAM_RESUME_PARAMS.some((p) => search.has(p));
}

export type SameOriginVerdict =
  { ok: true } | { ok: false; reason: "cross_site" | "origin_mismatch" | "no_origin" };

/**
 * `Sec-Fetch-Site: same-origin`, or, from a browser that doesn't send it, an `Origin` equal to the
 * app's. Neither header: refused, since a request without them can't show where it came from.
 */
export function checkSameOrigin(
  headers: Pick<Headers, "get">,
  appOrigin: string | null,
): SameOriginVerdict {
  const site = headers.get("sec-fetch-site");
  if (site) return site === "same-origin" ? { ok: true } : { ok: false, reason: "cross_site" };
  const origin = headers.get("origin");
  if (!origin) return { ok: false, reason: "no_origin" };
  return appOrigin !== null && origin === appOrigin
    ? { ok: true }
    : { ok: false, reason: "origin_mismatch" };
}

export const CROSS_ORIGIN_REFUSED = {
  error: "cross_origin",
  message: "Refused: this request didn't come from Cameron's own pages.",
} as const;
