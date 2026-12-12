import {
  McpConnectionPool,
  hashTools,
  normalizeTools,
  type ResolveMcpTool,
  type ServerCatalogEntry,
} from "@agentailor/mcp-disclosure";
import { ConnectError, openSession, recordAuthFailure } from "@/lib/mcp/connector";
import { isAuthFailure } from "@/lib/mcp/authFailure";
import { refreshCatalogFromManifest } from "@/lib/mcp/catalog";
import { redactingTool } from "@/lib/mcp/redactResults";
import type { MCPServer } from "@/types/mcp";

type ClassifyMcpError = (serverId: string, error: unknown) => Promise<"auth_required" | null>;

// On globalThis so dev hot reload reuses the pool instead of leaking connections (and processes).
const globalForPool = globalThis as typeof globalThis & { __mcpPool?: McpConnectionPool };
export const mcpPool = (globalForPool.__mcpPool ??= new McpConnectionPool());

/**
 * The middleware's `resolveTool` for one agent build. A server's `updatedAt` is its connection
 * version: any edit (or token write) bumps it, so the next call reconnects instead of reusing a
 * session opened with stale settings.
 */
export function createToolResolver(
  servers: MCPServer[],
  catalogs: Map<string, ServerCatalogEntry>,
): ResolveMcpTool {
  const byId = new Map(servers.map((s) => [s.id, s]));
  return async (serverId, toolName) => {
    const server = byId.get(serverId);
    if (!server) return { ok: false, error: "not_found", message: "Server is not enabled." };
    try {
      const { session, release } = await mcpPool.acquire(
        serverId,
        server.updatedAt.toISOString(),
        async () => {
          console.log(`[mcp-disclosure] connecting to ${server.name}`);
          const opened = await openSession(server);
          void checkFreshness(server, opened, catalogs.get(serverId));
          return opened;
        },
      );
      const tool = session.getTool(toolName);
      if (!tool) {
        release();
        return {
          ok: false,
          error: "unknown_tool",
          message: `The server no longer has "${toolName}".`,
        };
      }
      const redaction = { links: server.redactLinks, emails: server.redactEmails };
      return { ok: true, tool: redactingTool(tool, redaction), release };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof ConnectError ? error.code : "connect_failed",
        message: error instanceof Error ? error.message : String(error),
      };
    }
  };
}

/**
 * The middleware's `classifyError`: an HTTP server that took the connection and then refused a
 * tool call with a 401 (Google's Gmail server does) needs sign-in like one refused at connect
 * time, so the model gets `auth_required` and Connections offers Connect.
 */
export function createErrorClassifier(servers: MCPServer[]): ClassifyMcpError {
  const byId = new Map(servers.map((s) => [s.id, s]));
  return async (serverId, error) => {
    const server = byId.get(serverId);
    if (!server || server.type !== "http" || !isAuthFailure(error)) return null;
    await recordAuthFailure(server);
    return "auth_required";
  };
}

/** If the live tool list no longer matches the catalog, rewrite the row from this connection. */
async function checkFreshness(
  server: MCPServer,
  session: Awaited<ReturnType<typeof openSession>>,
  cached: ServerCatalogEntry | undefined,
): Promise<void> {
  try {
    const manifest = await session.manifest();
    if (cached && hashTools(normalizeTools(manifest.tools)) === cached.toolsHash) return;
    console.log(`[mcp-disclosure] ${server.name}: catalog is stale, refreshing`);
    await refreshCatalogFromManifest(server, manifest);
  } catch (error) {
    console.warn(`[mcp-disclosure] freshness check failed for ${server.name}:`, error);
  }
}
