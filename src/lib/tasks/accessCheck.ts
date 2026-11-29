import type { TaskDefinition } from "@agentailor/agent-tasks";
import * as mcpServerRepo from "@/lib/repositories/mcpServerRepository";
import * as grantRepo from "@/lib/repositories/toolGrantRepository";
import { needsAuth } from "@/lib/mcp/connector";
import { mergeAccess, missingAccessFor, recheck, type AccessServer } from "./access";
import type { MissingAccess } from "./missingAccess";

/**
 * The access check's reads: every server (enabled or not) and the task's grants. Reading stored
 * state only, never connecting. SERVER ONLY. See docs/TASKS.md.
 */

async function accessServers(): Promise<AccessServer[]> {
  return (await mcpServerRepo.list()).map((s) => ({
    id: s.id,
    name: s.name,
    enabled: s.enabled,
    needsAuth: needsAuth(s),
  }));
}

async function needed(task: TaskDefinition, servers: AccessServer[]) {
  const grants = await grantRepo.listGrants({ kind: "task", id: task.name });
  return missingAccessFor({ tools: task.tools ?? [], grants, servers });
}

/** Before a run: the servers its task declares or was granted that can't be used now. */
export async function checkTaskAccess(task: TaskDefinition): Promise<MissingAccess[]> {
  return needed(task, await accessServers());
}

/** For Continue: what the run paused on, and what its task needs, still unusable now. */
export async function recheckRunAccess(
  task: TaskDefinition,
  recorded: readonly MissingAccess[],
): Promise<MissingAccess[]> {
  const servers = await accessServers();
  return mergeAccess(recheck(recorded, servers), await needed(task, servers));
}

/**
 * What a mid-run pause recorded, said precisely (off, gone or signed out). An entry that is
 * usable by now is kept as the interrupt said: the run did pause on it.
 */
export async function describePaused(entries: MissingAccess[]): Promise<MissingAccess[]> {
  if (entries.length === 0) return [];
  const servers = await accessServers();
  return entries.map((e) => recheck([e], servers)[0] ?? e);
}
