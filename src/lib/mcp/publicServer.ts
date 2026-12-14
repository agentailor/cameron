import type { MCPServer, MCPServerType } from "@/types/mcp";
import type { ServerIdentity } from "@/lib/repositories/mcpServerIdentityRepository";
import { toPublicOAuthClient, type PublicOAuthClient } from "./oauthClient";

/**
 * An MCP server as the API returns it to the browser. Built field by field, so a column added to
 * {@link MCPServer} stays server-side until it is listed here. Tokens, client registrations, the
 * PKCE verifier, the sign-in state and the client secret are never listed.
 *
 * `env` and `headers` are included: the form edits them, and they are the owner's own values.
 */
export interface PublicMCPServer {
  id: string;
  name: string;
  description: string | null;
  type: MCPServerType;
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
  /** What the server says about itself (untrusted, cleaned): null until it has connected. */
  serverTitle: string | null;
  serverDescription: string | null;
  websiteUrl: string | null;
  /** Cameron's own URL for the server's icon, versioned so a new icon isn't cached; or null. */
  iconUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
}

type IdentityView = Pick<
  ServerIdentity,
  "title" | "description" | "websiteUrl" | "iconType" | "updatedAt"
>;

export function toPublicServer(
  server: MCPServer,
  identity: IdentityView | null = null,
): PublicMCPServer {
  return {
    id: server.id,
    name: server.name,
    description: server.description,
    type: server.type,
    enabled: server.enabled,
    command: server.command,
    args: server.args,
    env: server.env,
    url: server.url,
    headers: server.headers,
    requiresAuth: server.requiresAuth,
    oauthStatus: server.oauthStatus,
    oauthClient: toPublicOAuthClient(server.oauthClient),
    redactLinks: server.redactLinks,
    redactEmails: server.redactEmails,
    serverTitle: identity?.title ?? null,
    serverDescription: identity?.description ?? null,
    websiteUrl: identity?.websiteUrl ?? null,
    iconUrl: identity?.iconType
      ? `/api/mcp-servers/${encodeURIComponent(server.id)}/icon?v=${identity.updatedAt.getTime()}`
      : null,
    createdAt: server.createdAt,
    updatedAt: server.updatedAt,
  };
}
