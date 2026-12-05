/**
 * Features that are on in development and off in production unless the owner turns them on.
 * Zero imports. docs/API.md (API docs), docs/REQUEST_HARDENING.md (stdio servers).
 */

type Env = Record<string, string | undefined>;

export const API_DOCS_ENV = "CAMERON_API_DOCS";
export const ALLOW_STDIO_ENV = "CAMERON_ALLOW_STDIO";

const isOn = (value: string | undefined) => value?.trim().toLowerCase() === "true";

/** `NODE_ENV=production` is a hosted install. */
export function isHosted(env: Env): boolean {
  return env.NODE_ENV === "production";
}

/** /api-docs and /api/openapi. */
export function apiDocsEnabled(env: Env): boolean {
  return !isHosted(env) || isOn(env[API_DOCS_ENV]);
}

/** Creating, enabling and starting stdio MCP servers. */
export function stdioAllowed(env: Env): boolean {
  return !isHosted(env) || isOn(env[ALLOW_STDIO_ENV]);
}

export const STDIO_DISABLED_MESSAGE =
  `Stdio servers are off on this install: a stdio server is a program Cameron starts with its ` +
  `own access to your data. Set ${ALLOW_STDIO_ENV}=true to allow them, or use an HTTP server.`;
