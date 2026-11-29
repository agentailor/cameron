import { prefixedToolName } from "@agentailor/mcp-disclosure";
import { isGatedTool, requiresApproval } from "@/lib/agent/gatedTools";
import type { AccessProblem, MissingAccess } from "./missingAccess";

/**
 * Which connected servers a task run needs, and which of them can't be used now. Pure: the
 * caller reads the servers and grants. See docs/TASKS.md.
 */

/** A connected server as the check sees it, enabled or not. */
export interface AccessServer {
  id: string;
  name: string;
  enabled: boolean;
  /** Needs the owner to (re)authorize it, known without connecting. */
  needsAuth: boolean;
}

/** Cameron's own tools need no server; every other name is a server's `server_tool`. */
const isBuiltIn = (tool: string) => isGatedTool(tool) || !requiresApproval(tool);

/** The server a `server_tool` name belongs to: the longest name that prefixes it. */
export function serverForTool(tool: string, servers: readonly AccessServer[]) {
  return [...servers]
    .filter((s) => tool.startsWith(prefixedToolName(s.name, "")))
    .sort((a, b) => b.name.length - a.name.length)[0];
}

export function problemOf(server: AccessServer | undefined): AccessProblem | null {
  if (!server) return "missing";
  if (!server.enabled) return "off";
  return server.needsAuth ? "sign_in" : null;
}

/**
 * The servers a task needs, from its declared `tools` and its grants (a grant names its server's
 * id), each with what stops it now. Usable servers are left out; one entry per server.
 */
export function missingAccessFor(input: {
  tools: readonly string[];
  grants: readonly { tool: string; serverId: string | null }[];
  servers: readonly AccessServer[];
}): MissingAccess[] {
  const byId = new Map(input.servers.map((s) => [s.id, s]));
  const out = new Map<string, MissingAccess>();
  const add = (server: AccessServer | undefined, tool: string) => {
    const problem = problemOf(server);
    if (!problem) return;
    const key = server ? `id:${server.id}` : `tool:${tool}`;
    if (out.has(key)) return;
    out.set(
      key,
      server
        ? { server: server.name, serverId: server.id, problem }
        : { server: null, serverId: null, problem, tool },
    );
  };

  for (const grant of input.grants) {
    if (grant.serverId) add(byId.get(grant.serverId), grant.tool);
  }
  const granted = new Set(input.grants.filter((g) => g.serverId).map((g) => g.tool));
  for (const tool of input.tools) {
    if (isBuiltIn(tool) || granted.has(tool)) continue;
    add(serverForTool(tool, input.servers), tool);
  }
  return [...out.values()].sort((a, b) =>
    (a.server ?? a.tool ?? "").localeCompare(b.server ?? b.tool ?? ""),
  );
}

/**
 * Entries recorded earlier, checked again now: by server id, else by name (a server removed and
 * added back has a new id), else by tool. Entries that are usable now are left out.
 */
export function recheck(
  recorded: readonly MissingAccess[],
  servers: readonly AccessServer[],
): MissingAccess[] {
  const out: MissingAccess[] = [];
  for (const m of recorded) {
    const server =
      servers.find((s) => s.id === m.serverId) ??
      (m.server ? servers.find((s) => s.name === m.server) : undefined) ??
      (m.tool ? serverForTool(m.tool, servers) : undefined);
    const problem = problemOf(server);
    if (!problem) continue;
    out.push(
      server
        ? { server: server.name, serverId: server.id, problem }
        : { ...m, serverId: null, problem },
    );
  }
  return out;
}

/** Two lists merged, one entry per server (or tool). The first list wins. */
export function mergeAccess(...lists: readonly MissingAccess[][]): MissingAccess[] {
  const seen = new Map<string, MissingAccess>();
  for (const m of lists.flat()) {
    const key = m.serverId ? `id:${m.serverId}` : m.server ? `name:${m.server}` : `tool:${m.tool}`;
    if (!seen.has(key)) seen.set(key, m);
  }
  return [...seen.values()];
}
