import type { MCPTool } from "@/types/mcp";
import { toRequestBody, type ServerInput, type ServerTransport } from "@/lib/mcp/configParse";
import type { PublicOAuthClient } from "@/lib/mcp/oauthClient";

/**
 * An MCP server as `GET /api/mcp-servers` returns it (dates are ISO strings on the wire): the
 * `toPublicServer` shape, so no tokens, client registration or client secret.
 */
export interface MCPServerView {
  id: string;
  name: string;
  description: string | null;
  type: ServerTransport;
  enabled: boolean;
  command: string | null;
  args: unknown;
  env: unknown;
  url: string | null;
  headers: unknown;
  requiresAuth: boolean | null;
  oauthStatus: string | null;
  oauthClient: PublicOAuthClient | null;
  redactLinks: boolean;
  redactEmails: boolean;
  /** What the server says about itself once connected (untrusted, cleaned server-side). */
  serverTitle: string | null;
  serverDescription: string | null;
  websiteUrl: string | null;
  /** Cameron's own URL for the server's icon, or null when none was found. */
  iconUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ServerToolsErrorCode =
  | "not_found"
  | "auth_required"
  | "invalid_config"
  | "timeout"
  | "connect_failed"
  | "stdio_disabled";

/** A failed tools probe, kept typed so the UI can explain it rather than show a bare error. */
export class ServerToolsError extends Error {
  constructor(
    readonly code: ServerToolsErrorCode,
    message: string,
  ) {
    super(message);
  }
}

async function send<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const fetchServers = () => send<MCPServerView[]>("/api/mcp-servers");

export const createServer = (input: ServerInput) =>
  send<MCPServerView>("/api/mcp-servers", json("POST", toRequestBody(input)));

export const updateServer = (id: string, input: ServerInput) =>
  send<MCPServerView>("/api/mcp-servers", json("PATCH", { id, ...toRequestBody(input) }));

export const setServerEnabled = (id: string, enabled: boolean) =>
  send<MCPServerView>("/api/mcp-servers", json("PATCH", { id, enabled }));

/** What the model reads of this server's results; applies from the next call. */
export type ServerRedaction = Partial<Pick<MCPServerView, "redactLinks" | "redactEmails">>;

export const setServerRedaction = (id: string, redaction: ServerRedaction) =>
  send<MCPServerView>("/api/mcp-servers", json("PATCH", { id, ...redaction }));

/** Deletes the server's tokens: Cameron must sign in again before using it. */
export const signOutServer = (id: string) =>
  send<MCPServerView>(`/api/mcp-servers/${encodeURIComponent(id)}/sign-out`, { method: "POST" });

export const deleteServer = (id: string) =>
  send<{ success: boolean }>(`/api/mcp-servers?id=${encodeURIComponent(id)}`, { method: "DELETE" });

export async function fetchServerTools(id: string): Promise<MCPTool[]> {
  const response = await fetch(`/api/mcp-servers/${encodeURIComponent(id)}/tools`);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ServerToolsError(
      body.error ?? "connect_failed",
      body.message ?? `Request failed (${response.status})`,
    );
  }
  return body.tools;
}

export interface OAuthCheck {
  connected: boolean;
  authorizationUrl?: string;
  error?: string;
}

export const checkOAuth = (id: string) =>
  fetch(`/api/mcp/oauth/check/${encodeURIComponent(id)}`).then(
    (r) => r.json() as Promise<OAuthCheck>,
  );

/** The stored row as an editable definition. */
export function inputFromServer(server: MCPServerView): ServerInput {
  return {
    name: server.name,
    description: server.description ?? "",
    type: server.type,
    command: server.command ?? "",
    args: Array.isArray(server.args) ? server.args.map(String) : [],
    env: asStringRecord(server.env),
    url: server.url ?? "",
    headers: asStringRecord(server.headers),
    oauth: server.oauthClient
      ? {
          clientId: server.oauthClient.clientId,
          hasStoredSecret: server.oauthClient.hasSecret,
          scope: server.oauthClient.scope ?? "",
          authorizationParams: server.oauthClient.authorizationParams,
        }
      : null,
  };
}

function asStringRecord(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, String(v)]));
}
