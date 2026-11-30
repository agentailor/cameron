import * as grantRepo from "@/lib/repositories/toolGrantRepository";
import { grantRefusal, toGrantsView } from "@/lib/tasks/grantsView";
import { isGrantableIn } from "@/lib/tasks/grants";
import type { GrantsView } from "@/types/task";
import { EMAIL_CHANNEL } from "@/types/channels";

/** The two writes a forwarded receipt needs, offered as suggestions. */
export const EMAIL_SUGGESTED_GRANTS = ["log_from_document", "log_expense"];

const scope = { kind: "channel", id: EMAIL_CHANNEL } as const;

/** Email's grant checklist: Cameron's own writes only, never a connected server's tools. */
export async function readEmailGrants(): Promise<GrantsView> {
  const granted = await grantRepo.listTools(scope);
  return toGrantsView({
    task: EMAIL_CHANNEL,
    granted,
    suggested: EMAIL_SUGGESTED_GRANTS,
    servers: [],
  });
}

/** Replace email's grants. A refusal names the first tool it can't grant. */
export async function saveEmailGrants(
  tools: readonly string[],
): Promise<{ ok: true; view: GrantsView } | { ok: false; error: string }> {
  const view = await readEmailGrants();
  const already = new Set(await grantRepo.listTools(scope));
  for (const tool of tools) {
    const refusal = grantRefusal(tool, view, already);
    if (refusal) return { ok: false, error: refusal };
    if (!isGrantableIn("channel", tool)) {
      return { ok: false, error: `${tool} can't be granted to email: only Cameron's own writes.` };
    }
  }
  await grantRepo.replaceGrants(
    scope,
    tools.map((tool) => ({ tool, serverId: null })),
  );
  return { ok: true, view: await readEmailGrants() };
}
