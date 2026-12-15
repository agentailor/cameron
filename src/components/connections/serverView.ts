import { OAuthStatus } from "@/lib/mcp/oauth-status";
import type { MCPServerView } from "@/services/mcpService";

/**
 * How a server reads on the Connections page: its name, its address in short, and one state.
 * Pure, so the grid, the server's page and the tests agree.
 */

/** The server's own title when it gave one, else the name the owner configured. */
export function displayNameOf(server: Pick<MCPServerView, "name" | "serverTitle">): string {
  return server.serverTitle ?? server.name;
}

/** The host of an http server, or the command of a stdio one, for one muted line. */
export function addressOf(
  server: Pick<MCPServerView, "type" | "url" | "command" | "args">,
): string {
  if (server.type === "http") {
    try {
      return new URL(server.url ?? "").host;
    } catch {
      return server.url ?? "";
    }
  }
  const args = Array.isArray(server.args) ? server.args.map(String) : [];
  return [server.command ?? "", ...args].join(" ").trim();
}

/**
 * What the line under the name says the server does: the server's own description when it gave
 * one, else the owner's. Display only: the owner's description still decides what the agent sees.
 * The server's is capped when saved (`identityFromServerInfo`); the tile clamps either to two lines.
 */
export function aboutOf(
  server: Pick<MCPServerView, "description" | "serverDescription">,
): string | null {
  return server.serverDescription || server.description || null;
}

export type ServerState =
  | "ready" // on, nothing to do (no sign-in, or signed in)
  | "needs_sign_in" // on, but it can't be used until the owner signs in
  | "sign_in_expired"
  | "blocked" // a stdio server on an install that doesn't start them
  | "off";

export const NEEDS_CONNECT = new Set<string>([
  OAuthStatus.REQUIRED,
  OAuthStatus.EXPIRED,
  OAuthStatus.UNKNOWN,
]);

export function stateOf(
  server: Pick<MCPServerView, "type" | "enabled" | "oauthStatus">,
  stdioAllowed: boolean,
): ServerState {
  if (server.type === "stdio" && !stdioAllowed) return "blocked";
  if (!server.enabled) return "off";
  if (server.type === "http" && server.oauthStatus === OAuthStatus.EXPIRED) {
    return "sign_in_expired";
  }
  if (server.type === "http" && server.oauthStatus && NEEDS_CONNECT.has(server.oauthStatus)) {
    return "needs_sign_in";
  }
  return "ready";
}

/** A state needing the owner draws its card as a decision (amber): nothing else does. */
export const needsOwner = (state: ServerState) =>
  state === "needs_sign_in" || state === "sign_in_expired";

export function stateLabel(
  state: ServerState,
  server: Pick<MCPServerView, "type" | "oauthStatus">,
): string {
  switch (state) {
    case "blocked":
      return "Stdio is off on this install";
    case "off":
      return "Off";
    case "needs_sign_in":
      return server.oauthStatus === OAuthStatus.UNKNOWN ? "Sign-in not checked" : "Needs sign-in";
    case "sign_in_expired":
      return "Sign-in expired";
    case "ready":
      return server.oauthStatus === OAuthStatus.CONNECTED ? "Signed in" : "Ready";
  }
}

export const serverHref = (id: string) => `/settings/connections/${encodeURIComponent(id)}`;
export const ADD_CONNECTION_HREF = "/settings/connections/new";
