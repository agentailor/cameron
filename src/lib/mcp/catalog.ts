import {
  refreshServerCatalog,
  type DisclosureServer,
  type ServerCatalogEntry,
  type ServerManifest,
} from "@agentailor/mcp-disclosure";
import * as mcpServerRepo from "@/lib/repositories/mcpServerRepository";
import * as catalogRepo from "@/lib/repositories/mcpServerCatalogRepository";
import { stdioAllowed } from "@/lib/config/hostedFeatures";
import type { ServerToolsError } from "@/lib/agent/mcp";
import { ConnectError, needsAuth, openSession } from "@/lib/mcp/connector";
import { createServerSummarizer } from "@/lib/mcp/summarize";
import type { MCPServer } from "@/types/mcp";

export type CatalogRefreshResult =
  | { ok: true; entry: ServerCatalogEntry }
  | { ok: false; error: ServerToolsError | "not_found"; message: string };

/** Opens a short-lived session (not the pool's: the settings may have just changed) to read it. */
async function fetchManifest(server: MCPServer): Promise<ServerManifest> {
  const session = await openSession(server);
  try {
    return await session.manifest();
  } finally {
    await session.close().catch(() => {});
  }
}

/** Writes a catalog row from a manifest already read. */
async function writeCatalog(
  server: MCPServer,
  manifest: ServerManifest,
): Promise<ServerCatalogEntry> {
  return refreshServerCatalog(server, {
    fetchManifest: async () => manifest,
    readEntry: () => catalogRepo.get(server.id),
    writeEntry: catalogRepo.upsert,
    // The owner's description wins, so a generated one would never be shown.
    summarize: server.description ? undefined : await createServerSummarizer(),
  });
}

/** How long a chat message waits for a missing catalog row; the refresh itself keeps going. */
export const CATALOG_WAIT_MS = 5_000;

/** After a failed refresh, chat messages stop retrying that server version for this long. */
export const FAILED_RETRY_MS = 5 * 60_000;

const inFlight = new Map<string, Promise<CatalogRefreshResult>>();
const lastFailure = new Map<string, number>();

const versionKey = (server: MCPServer) => `${server.id}:${server.updatedAt.toISOString()}`;

/**
 * One refresh per server version at a time, so repeated messages don't spawn it repeatedly.
 * `manifest` skips connecting when a session has already read it.
 */
function refresh(server: MCPServer, manifest?: ServerManifest): Promise<CatalogRefreshResult> {
  const key = versionKey(server);
  const running = inFlight.get(key);
  if (running) return running;
  const started = runRefresh(server, manifest).finally(() => inFlight.delete(key));
  inFlight.set(key, started);
  return started;
}

async function runRefresh(
  server: MCPServer,
  manifest?: ServerManifest,
): Promise<CatalogRefreshResult> {
  const key = versionKey(server);
  try {
    const entry = await writeCatalog(server, manifest ?? (await fetchManifest(server)));
    lastFailure.delete(key);
    return { ok: true, entry };
  } catch (error) {
    lastFailure.set(key, Date.now());
    const message = error instanceof Error ? error.message : String(error);
    const code = error instanceof ConnectError ? error.code : "connect_failed";
    console.warn(`[mcp-disclosure] catalog refresh failed for ${server.name}: ${message}`);
    return { ok: false, error: code, message };
  }
}

/** Rewrites the catalog row from a manifest a pooled session already read. */
export function refreshCatalogFromManifest(
  server: MCPServer,
  manifest: ServerManifest,
): Promise<CatalogRefreshResult> {
  return refresh(server, manifest);
}

/** Connects to the server and rewrites its catalog row. A failure keeps the previous row. */
export async function refreshServerCatalogById(id: string): Promise<CatalogRefreshResult> {
  const server = await mcpServerRepo.getById(id);
  if (!server) return { ok: false, error: "not_found", message: "Server not found" };
  return refresh(server);
}

/** For `after()` in routes: never throws, so a refresh can't fail the request that queued it. */
export async function refreshCatalogQuietly(id: string): Promise<void> {
  await refreshServerCatalogById(id).catch((error) =>
    console.warn(`[mcp-disclosure] catalog refresh crashed for ${id}:`, error),
  );
}

export interface LoadedServers {
  /** What the disclosure middleware sees. */
  servers: DisclosureServer[];
  /** The enabled rows, for connecting on demand. */
  records: MCPServer[];
  catalogs: Map<string, ServerCatalogEntry>;
}

/** A missing row's refresh, waited on for at most {@link CATALOG_WAIT_MS}. */
async function refreshWithinWait(server: MCPServer): Promise<ServerCatalogEntry | null> {
  const failedAt = lastFailure.get(versionKey(server));
  if (failedAt !== undefined && Date.now() - failedAt < FAILED_RETRY_MS) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = await Promise.race([
    refresh(server),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), CATALOG_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
  if (result === null) {
    console.log(`[mcp-disclosure] ${server.name}: still refreshing, unavailable for this message`);
  }
  return result?.ok ? result.entry : null;
}

/**
 * Every enabled server with its catalog row. Nothing connects here unless a server has no row
 * (the first request after it was added, or a refresh that never ran) — then a refresh runs, and
 * a server it can't finish in time is returned with `catalog: null`: unavailable for this
 * message, never an error. A server needing sign-in is not refreshed (it can't be listed yet).
 */
export async function loadDisclosureServers(): Promise<LoadedServers> {
  try {
    // A stdio server this install won't start is left out, not offered and then refused.
    const records = (await mcpServerRepo.listEnabled()).filter(
      (s) => s.type !== "stdio" || stdioAllowed(process.env),
    );
    const rows = await catalogRepo.listByServerIds(records.map((s) => s.id));
    const catalogs = new Map(rows.map((r) => [r.serverId, r]));
    const servers = await Promise.all(
      records.map(async (server) => {
        let catalog = catalogs.get(server.id) ?? null;
        const authRequired = needsAuth(server);
        // Listing tools needs the sign-in too; such a server is shown without them.
        if (!catalog && !authRequired) {
          catalog = await refreshWithinWait(server);
          if (catalog) catalogs.set(server.id, catalog);
        }
        return {
          id: server.id,
          name: server.name,
          description: server.description,
          authRequired,
          catalog,
        };
      }),
    );
    return { servers, records, catalogs };
  } catch (error) {
    console.error("[mcp-disclosure] failed to load the server catalog:", error);
    return { servers: [], records: [], catalogs: new Map() };
  }
}
