import * as identityRepo from "@/lib/repositories/mcpServerIdentityRepository";
import type { ServerIdentity } from "@/lib/repositories/mcpServerIdentityRepository";
import type { MCPServer } from "@/types/mcp";
import { findServerIcon } from "./serverIcon";
import { fingerprint, identityFromServerInfo, type ServerInfo } from "./serverIdentity";

/**
 * Saves what a server said about itself when Cameron connected, and looks for its icon. Called
 * by the connector after every successful connect (the agent's, the tools probe's, the catalog
 * refresh after a save or a sign-in), detached: it never delays or fails a connection.
 *
 * Nothing is written when nothing changed. An icon is looked for again when what the server
 * sent (or its URL) changed, or once a day while none was found.
 */

export const ICON_RETRY_MS = 24 * 60 * 60_000;

const inFlight = new Map<string, Promise<void>>();

/** The server's address as part of the fingerprint: a new URL may be another server. */
function targetOf(server: MCPServer): string | null {
  if (server.type === "http") return server.url;
  return [server.command, ...(Array.isArray(server.args) ? server.args : [])].join(" ");
}

export function needsUpdate(
  existing: Pick<ServerIdentity, "infoHash" | "iconType" | "iconCheckedAt"> | null,
  infoHash: string,
  now: number,
): boolean {
  if (!existing || existing.infoHash !== infoHash) return true;
  return !existing.iconType && now - existing.iconCheckedAt.getTime() >= ICON_RETRY_MS;
}

async function record(server: MCPServer, info: ServerInfo | undefined): Promise<void> {
  const identity = identityFromServerInfo(info);
  const infoHash = fingerprint({ identity, target: targetOf(server) });
  const existing = await identityRepo.get(server.id);
  if (!needsUpdate(existing, infoHash, Date.now())) return;

  const serverUrl = server.type === "http" ? server.url : null;
  const icon = await findServerIcon(identity, serverUrl).catch(() => null);
  await identityRepo.upsert({
    serverId: server.id,
    title: identity.title,
    description: identity.description,
    websiteUrl: identity.websiteUrl,
    version: identity.version,
    infoHash,
    iconType: icon?.type ?? null,
    iconData: icon?.bytes ?? null,
    iconSource: icon?.source ?? null,
    iconCheckedAt: new Date(),
  });
}

/** One recording per server at a time; never throws. */
export function recordServerIdentity(
  server: MCPServer,
  info: ServerInfo | undefined,
): Promise<void> {
  const running = inFlight.get(server.id);
  if (running) return running;
  const started = record(server, info)
    .catch((error) =>
      console.warn(
        `[mcp] couldn't save what ${server.name} says about itself:`,
        error instanceof Error ? error.message : error,
      ),
    )
    .finally(() => inFlight.delete(server.id));
  inFlight.set(server.id, started);
  return started;
}
