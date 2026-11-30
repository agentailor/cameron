export const RESEND_API_URL = "https://api.resend.com";
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

export type ResendErrorCode =
  /** Resend's own `name` (e.g. `rate_limit_exceeded`), or one of ours below. */
  (string & {}) | "inbox_agent_enabled" | "unknown_thread" | "network_error";

/** A failed call. Never carries the API key or a signed download URL. */
export class ResendError extends Error {
  constructor(
    readonly code: ResendErrorCode,
    message: string,
    readonly status?: number,
    /** Seconds to wait, from `retry-after` on a 429. */
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "ResendError";
  }
}

export interface ClientOptions {
  apiKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  requestTimeoutMs?: number;
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH";
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

export interface ResendClient {
  request<T>(path: string, opts?: RequestOptions): Promise<T>;
  /** Download a signed URL. Sends no credentials: the URL is on Resend's CDN, not the API. */
  download(url: string, signal?: AbortSignal): Promise<Uint8Array>;
}

function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export function createResendClient(opts: ClientOptions): ResendClient {
  const baseUrl = (opts.baseUrl ?? RESEND_API_URL).replace(/\/+$/, "");
  const doFetch = opts.fetch ?? fetch;
  const timeoutMs = opts.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;

  async function send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await doFetch(url, init);
    } catch (error) {
      if (init.signal?.aborted) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      throw new ResendError("network_error", `Couldn't reach Resend: ${reason}`);
    }
  }

  return {
    async request<T>(path: string, req: RequestOptions = {}): Promise<T> {
      const url = new URL(baseUrl + path);
      for (const [key, value] of Object.entries(req.query ?? {})) {
        if (value !== undefined) url.searchParams.set(key, String(value));
      }
      const headers: Record<string, string> = { Authorization: `Bearer ${opts.apiKey}` };
      if (req.body !== undefined) headers["Content-Type"] = "application/json";
      if (req.idempotencyKey) headers["Idempotency-Key"] = req.idempotencyKey;

      const res = await send(url.toString(), {
        method: req.method ?? "GET",
        headers,
        body: req.body === undefined ? undefined : JSON.stringify(req.body),
        signal: withTimeout(req.signal, timeoutMs),
      });
      const text = await res.text();
      const json: unknown = text ? safeJson(text) : undefined;
      if (!res.ok) {
        const err = (json ?? {}) as { name?: string; message?: string };
        const retryAfter = Number(res.headers.get("retry-after"));
        throw new ResendError(
          err.name ?? `http_${res.status}`,
          err.message ?? `Resend answered ${res.status} for ${req.method ?? "GET"} ${path}.`,
          res.status,
          Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
        );
      }
      return json as T;
    },

    async download(url: string, signal?: AbortSignal): Promise<Uint8Array> {
      const res = await send(url, { signal: withTimeout(signal, timeoutMs) });
      if (!res.ok) {
        throw new ResendError(`http_${res.status}`, `Attachment download failed (${res.status}).`);
      }
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
