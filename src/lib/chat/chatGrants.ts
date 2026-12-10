import * as grantRepo from "@/lib/repositories/toolGrantRepository";
import { grantRefusal, toGrantsView, withServers } from "@/lib/tasks/grantsView";
import { isGrantableIn } from "@/lib/tasks/grants";
import { listServerTools } from "@/lib/tasks/toolInfo";
import type { GrantScope } from "@/types/grant";
import type { GrantsView } from "@/types/task";

/**
 * What chat may do without stopping for approval: one scope for every conversation. The owner is
 * in the thread, so a connected server's tools can be granted too (unlike email). Read per
 * message, since the agent is rebuilt for each one. See docs/GRANTS.md.
 */
export const CHAT_SCOPE: GrantScope = { kind: "chat", id: "chat" };

type SaveResult = { ok: true; view: GrantsView } | { ok: false; error: string };

/** The tools the agent runs without asking in chat, as stored and still grantable. */
export async function chatGrantedTools(): Promise<string[]> {
  const stored = await grantRepo.listTools(CHAT_SCOPE);
  return stored.filter((tool) => isGrantableIn("chat", tool));
}

/** Every tool chat could be granted, and which are. */
export async function readChatGrants(): Promise<GrantsView> {
  const [granted, servers] = await Promise.all([
    grantRepo.listTools(CHAT_SCOPE),
    listServerTools(),
  ]);
  return toGrantsView({ task: CHAT_SCOPE.id, granted, suggested: [], servers });
}

/** Replace chat's grants. A refusal names the first tool it can't grant. */
export async function saveChatGrants(tools: readonly string[]): Promise<SaveResult> {
  const [existing, servers] = await Promise.all([
    grantRepo.listGrants(CHAT_SCOPE),
    listServerTools(),
  ]);
  const already = new Set(existing.map((g) => g.tool));
  const view = toGrantsView({ task: CHAT_SCOPE.id, granted: [], suggested: [], servers });
  for (const tool of tools) {
    const refusal = grantRefusal(tool, view, already);
    if (refusal) return { ok: false, error: refusal };
  }
  await grantRepo.replaceGrants(CHAT_SCOPE, withServers(tools, servers, existing));
  return { ok: true, view: await readChatGrants() };
}

/**
 * Whether the owner may always allow these tools on a resume: each must be a call they approved
 * in this pause. The first refusal, or null. Pure; grantability is checked by `addChatGrants`.
 */
export function alwaysAllowChatRefusal(
  tools: readonly string[],
  approved: readonly string[],
): string | null {
  for (const tool of tools) {
    if (!approved.includes(tool)) return `${tool} isn't an approved call in this pause.`;
  }
  return null;
}

/** Add these tools beside chat's own ("Always allow" on an approval card), all or none. */
export async function addChatGrants(tools: readonly string[]): Promise<SaveResult> {
  const [existing, servers] = await Promise.all([
    grantRepo.listGrants(CHAT_SCOPE),
    listServerTools(),
  ]);
  const view = toGrantsView({ task: CHAT_SCOPE.id, granted: [], suggested: [], servers });
  for (const tool of tools) {
    const refusal = grantRefusal(tool, view, new Set());
    if (refusal) return { ok: false, error: refusal };
  }
  await grantRepo.addGrants(CHAT_SCOPE, withServers(tools, servers, existing));
  return { ok: true, view: await readChatGrants() };
}
