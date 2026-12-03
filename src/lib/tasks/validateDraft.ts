import type { TaskDefinition, TaskDraft } from "@agentailor/agent-tasks";
import * as mcpServerRepo from "@/lib/repositories/mcpServerRepository";
import * as catalogRepo from "@/lib/repositories/mcpServerCatalogRepository";
import { needsAuth } from "@/lib/mcp/connector";
import { ownerTimezone } from "@/lib/config/timezone";
import * as ownTaskRepo from "@/lib/repositories/ownTaskRepository";
import * as grantRepo from "@/lib/repositories/toolGrantRepository";
import { checkNewTask, checkTaskChange, type OwnTaskProblem, type TaskChanges } from "./ownTasks";
import {
  catalogToolNames,
  checkDraftTools,
  nextRuns,
  type DraftServer,
  type DraftTool,
} from "./draftTools";

/**
 * Everything `validate_task` reports about a drafted task: the stored-task rules (`checkNewTask`),
 * its tools against the connected servers, and its next runs. A draft under the name of one of
 * the owner's tasks is checked as a change to it (`checkTaskChange`): what changes, the grants
 * it removes, and the version it was checked against. SERVER ONLY.
 */

export interface DraftValidation {
  ok: boolean;
  problems: OwnTaskProblem[];
  /** Plain words, in `timezone`; empty while the schedule is invalid. */
  nextRuns: string[];
  timezone: { name: string; isOwners: boolean };
  tools: DraftTool[];
  suggestedGrants: string[];
  /** The task as it would be stored, when `ok`. */
  task?: TaskDefinition;
  /** Set when the draft changes one of the owner's tasks. */
  edit?: { version: string; changes: TaskChanges; removesGrants: string[] };
}

export async function loadDraftServers(): Promise<DraftServer[]> {
  const servers = await mcpServerRepo.list();
  const catalogs = new Map(
    (await catalogRepo.listByServerIds(servers.map((s) => s.id))).map((c) => [c.serverId, c]),
  );
  return servers.map((s) => ({
    name: s.name,
    enabled: s.enabled,
    signedIn: !needsAuth(s),
    tools: catalogToolNames(s.name, catalogs.get(s.id)?.tools ?? []),
  }));
}

/** `servers` defaults to the stored ones; the eval harness passes its mock servers. */
export async function validateDraft(
  draft: TaskDraft,
  opts: { now?: Date; servers?: DraftServer[] } = {},
): Promise<DraftValidation> {
  const now = opts.now ?? new Date();
  const current = draft.name?.trim() ? await ownTaskRepo.get(draft.name.trim()) : null;
  const change = current ? checkTaskChange(draft, current) : null;
  const check = change ?? (await checkNewTask(draft));
  const problems: OwnTaskProblem[] = check.ok ? [] : [...check.problems];
  const names = Array.isArray(draft.tools) ? (draft.tools as string[]) : [];
  const toolCheck = checkDraftTools(names, opts.servers ?? (await loadDraftServers()));
  problems.push(...toolCheck.problems);

  const own = await ownerTimezone();
  const zone = draft.timezone?.trim() || own.timezone;
  const scheduleOk = !problems.some((p) => p.field === "schedule");
  return {
    ok: problems.length === 0,
    problems,
    nextRuns: scheduleOk && draft.schedule ? nextRuns(draft.schedule.trim(), zone, now) : [],
    timezone: { name: zone, isOwners: !draft.timezone?.trim() },
    tools: toolCheck.tools,
    suggestedGrants: toolCheck.suggestedGrants,
    ...(problems.length === 0 && check.ok ? { task: check.task } : {}),
    ...(current
      ? {
          edit: {
            version: current.version,
            changes: change?.ok ? change.changes : {},
            removesGrants: await grantRepo.listTools({ kind: "task", id: current.name }),
          },
        }
      : {}),
  };
}
