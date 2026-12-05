/**
 * The OpenID Connect client: authorization code + PKCE, `state` and `nonce`, through
 * `openid-client`. The only file importing it. docs/SIGN_IN.md.
 */
import * as client from "openid-client";
import type { SignInConfig } from "./config";

export const CALLBACK_PATH = "/api/auth/callback";
const SCOPE = "openid email";
/** Provider metadata is re-read after this long, or after a failure. */
const DISCOVERY_TTL_MS = 60 * 60 * 1000;

interface Cached {
  key: string;
  at: number;
  config: Promise<client.Configuration>;
}

// On globalThis: each route bundle has its own copy of this module.
const CACHE = Symbol.for("cameron.auth.oidcConfig");

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || /^127\./.test(hostname);
}

async function discover(cfg: SignInConfig): Promise<client.Configuration> {
  const insecure = cfg.issuer.protocol === "http:" && isLoopback(cfg.issuer.hostname);
  const config = await client.discovery(
    cfg.issuer,
    cfg.clientId,
    undefined,
    undefined,
    insecure ? { execute: [client.allowInsecureRequests] } : undefined,
  );
  const methods = config.serverMetadata().token_endpoint_auth_methods_supported;
  const auth =
    tokenAuthMethod(methods) === "post"
      ? client.ClientSecretPost(cfg.clientSecret)
      : client.ClientSecretBasic(cfg.clientSecret);
  const configured = new client.Configuration(
    config.serverMetadata(),
    cfg.clientId,
    undefined,
    auth,
  );
  if (insecure) client.allowInsecureRequests(configured);
  return configured;
}

/**
 * Post whenever the provider lists it: Basic percent-encodes `-`, `.` and `_` in the id and
 * secret, which Google doesn't decode (docs/SIGN_IN.md). Basic is the default when unlisted.
 */
export function tokenAuthMethod(supported: readonly string[] | undefined): "post" | "basic" {
  return supported?.includes("client_secret_post") ? "post" : "basic";
}

function configuration(cfg: SignInConfig): Promise<client.Configuration> {
  const store = globalThis as { [CACHE]?: Cached };
  const key = `${cfg.issuer.href}|${cfg.clientId}|${cfg.clientSecret.length}`;
  const cached = store[CACHE];
  if (cached && cached.key === key && Date.now() - cached.at < DISCOVERY_TTL_MS) {
    return cached.config;
  }
  const config = discover(cfg);
  store[CACHE] = { key, at: Date.now(), config };
  config.catch(() => {
    if (store[CACHE]?.config === config) delete store[CACHE];
  });
  return config;
}

export interface StartedSignIn {
  url: URL;
  state: string;
  nonce: string;
  verifier: string;
}

/** The provider's authorization URL for a new attempt, and the secrets that bind it. */
export async function startSignIn(cfg: SignInConfig, redirectUri: string): Promise<StartedSignIn> {
  const config = await configuration(cfg);
  const verifier = client.randomPKCECodeVerifier();
  const state = client.randomState();
  const nonce = client.randomNonce();
  const url = client.buildAuthorizationUrl(config, {
    redirect_uri: redirectUri,
    scope: SCOPE,
    code_challenge: await client.calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
    state,
    nonce,
  });
  return { url, state, nonce, verifier };
}

/**
 * Exchanges the callback's code and validates the ID token (signature, issuer, audience, expiry,
 * nonce). `callbackUrl` is the registered redirect URI plus the callback's query.
 */
export async function finishSignIn(
  cfg: SignInConfig,
  callbackUrl: URL,
  attempt: { state: string; nonce: string; verifier: string },
): Promise<Record<string, unknown>> {
  const config = await configuration(cfg);
  const tokens = await client.authorizationCodeGrant(config, callbackUrl, {
    pkceCodeVerifier: attempt.verifier,
    expectedState: attempt.state,
    expectedNonce: attempt.nonce,
    idTokenExpected: true,
  });
  return (tokens.claims() ?? {}) as Record<string, unknown>;
}

export type CallbackFailure =
  | { kind: "refused"; reason: "invalid_token" }
  | { kind: "failed"; error: string };

/** The library's codes for a token response or ID token that didn't validate. */
const TOKEN_REJECTED = new Set([
  "OAUTH_INVALID_RESPONSE",
  "OAUTH_JWT_CLAIM_COMPARISON_FAILED",
  "OAUTH_JWT_TIMESTAMP_CHECK_FAILED",
  "OAUTH_JSON_ATTRIBUTE_COMPARISON_FAILED",
  "OAUTH_KEY_SELECTION_FAILED",
]);

/** A short code safe for the log: letters, digits, `_ . -`, at most 64 characters. */
function logCode(value: unknown, fallback: string): string {
  return typeof value === "string" && /^[a-z0-9_.-]{1,64}$/i.test(value) ? value : fallback;
}

/** What a thrown callback error means: a token that didn't validate, or a failure to finish. */
export function classifyCallbackError(error: unknown): CallbackFailure {
  if (error instanceof client.AuthorizationResponseError) {
    return { kind: "failed", error: logCode(error.error, "authorization_error") };
  }
  if (error instanceof client.ResponseBodyError) {
    return { kind: "failed", error: logCode(error.error, "token_error") };
  }
  const code = (error as { code?: unknown })?.code;
  if (typeof code === "string" && TOKEN_REJECTED.has(code)) {
    return { kind: "refused", reason: "invalid_token" };
  }
  if (typeof code === "string" && code.startsWith("OAUTH_")) {
    return { kind: "failed", error: logCode(code.toLowerCase(), "oauth_error") };
  }
  return { kind: "failed", error: "provider_unreachable" };
}
