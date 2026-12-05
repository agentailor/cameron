import { validateTask, type TaskDefinition, type TaskDraft } from "@agentailor/agent-tasks";
import * as ownTaskRepo from "@/lib/repositories/ownTaskRepository";
import { ConflictError } from "@/lib/database/errors";
import * as taskRepo from "@/lib/repositories/taskRepository";
import { deleteThreadCheckpoints } from "@/lib/agent/memory";
import { fileKeysOfRunWrites, fileKeysOfThread, releaseFiles } from "@/lib/storage/fileCleanup";
import { isBuiltInName, refreshOwnTasks } from "./registry";

/**
 * The owner's own tasks: the one check every path runs before storing one (the agent's tools,
 * the page), so none can store a task another would refuse. SERVER ONLY. See docs/TASKS.md.
 */

/** How many tasks of their own an owner may have: insurance against a loop creating tasks. */
export const MAX_OWN_TASKS = 20;

export type OwnTaskProblem = { field: "name" | "count" | string; message: string };

/** A built-in name, whether the draft meant to create or to change: neither is possible. */
const builtInNameMessage = (name: string) =>
  `"${name}" is a built-in task: it can't be changed, and a new task needs another name.`;

export type OwnTaskCheck =
  | { ok: true; task: TaskDefinition }
  | { ok: false; problems: OwnTaskProblem[] };

/**
 * Whether a draft can be stored as a new task: valid (`validateTask`), a name no built-in task
 * and none of the owner's has, and under the cap.
 */
export async function checkNewTask(draft: TaskDraft): Promise<OwnTaskCheck> {
  const checked = validateTask(draft);
  const problems: OwnTaskProblem[] = checked.ok ? [] : [...checked.problems];
  const name = draft.name?.trim();
  if (name && !problems.some((p) => p.field === "name")) {
    if (isBuiltInName(name)) {
      problems.push({ field: "name", message: builtInNameMessage(name) });
    } else if (await ownTaskRepo.get(name)) {
      problems.push({ field: "name", message: `You already have a task named "${name}".` });
    }
  }
  if ((await ownTaskRepo.count()) >= MAX_OWN_TASKS) {
    problems.push({
      field: "count",
      message: `You have ${MAX_OWN_TASKS} tasks of your own, the most allowed. Delete one first.`,
    });
  }
  if (problems.length > 0 || !checked.ok) return { ok: false, problems };
  return { ok: true, task: checked.task };
}

/** Check and store a new task, then reload the registry so the scheduler sees it. */
export async function createOwnTask(draft: TaskDraft): Promise<OwnTaskCheck> {
  const check = await checkNewTask(draft);
  if (!check.ok) return check;
  try {
    await ownTaskRepo.create(check.task);
  } catch (error) {
    // Two creations racing for one name: the database decides, and the loser hears why.
    if (error instanceof ConflictError) {
      return {
        ok: false,
        problems: [
          { field: "name", message: `You already have a task named "${check.task.name}".` },
        ],
      };
    }
    throw error;
  }
  await refreshOwnTasks();
  return check;
}

/** What a change to a task does, field by field (`from` → `to`); absent fields are unchanged. */
export interface TaskChanges {
  description?: { from: string; to: string };
  schedule?: { from: string; to: string };
  timezone?: { from: string | null; to: string | null };
  tools?: { added: string[]; removed: string[] };
  brief?: { from: string; to: string };
}

/** The difference between a stored task and its new definition. Pure. */
export function diffTask(current: TaskDefinition, next: TaskDefinition): TaskChanges {
  const changes: TaskChanges = {};
  if (current.description !== next.description) {
    changes.description = { from: current.description, to: next.description };
  }
  if (current.schedule !== next.schedule) {
    changes.schedule = { from: current.schedule, to: next.schedule };
  }
  if ((current.timezone ?? null) !== (next.timezone ?? null)) {
    changes.timezone = { from: current.timezone ?? null, to: next.timezone ?? null };
  }
  const before = new Set(current.tools ?? []);
  const after = new Set(next.tools ?? []);
  const added = [...after].filter((t) => !before.has(t)).sort();
  const removed = [...before].filter((t) => !after.has(t)).sort();
  if (added.length > 0 || removed.length > 0) changes.tools = { added, removed };
  if (current.brief !== next.brief) changes.brief = { from: current.brief, to: next.brief };
  return changes;
}

export type TaskChangeCheck =
  | { ok: true; task: TaskDefinition; current: ownTaskRepo.OwnTask; changes: TaskChanges }
  | { ok: false; problems: OwnTaskProblem[]; current: ownTaskRepo.OwnTask };

/**
 * Whether a draft can replace one of the owner's tasks (`current`, under the same name): valid,
 * and different from what is stored. No name or cap check: the task already exists.
 */
export function checkTaskChange(draft: TaskDraft, current: ownTaskRepo.OwnTask): TaskChangeCheck {
  const checked = validateTask(draft);
  if (!checked.ok) return { ok: false, problems: [...checked.problems], current };
  const changes = diffTask(current, checked.task);
  if (Object.keys(changes).length === 0) {
    return {
      ok: false,
      problems: [{ field: "task", message: "Nothing changes: this is the task as it is." }],
      current,
    };
  }
  return { ok: true, task: checked.task, current, changes };
}

export type OwnTaskUpdate =
  | { ok: true; task: TaskDefinition; removedGrants: string[] }
  | { ok: false; error: "not_found" | "stale" }
  | { ok: false; error: "invalid"; problems: OwnTaskProblem[] };

/**
 * Change one of the owner's tasks if it is still at `version`, dropping its grants in the same
 * transaction, then reload the registry. See docs/TASKS.md.
 */
export async function updateOwnTask(draft: TaskDraft, version: string): Promise<OwnTaskUpdate> {
  const current = await ownTaskRepo.get(draft.name?.trim() ?? "");
  if (!current) return { ok: false, error: "not_found" };
  if (current.version !== version) return { ok: false, error: "stale" };
  const check = checkTaskChange(draft, current);
  if (!check.ok) return { ok: false, error: "invalid", problems: check.problems };
  const written = await ownTaskRepo.updateIfUnchanged(check.task, version);
  if (written.status !== "updated") return { ok: false, error: written.status };
  await refreshOwnTasks();
  return { ok: true, task: check.task, removedGrants: written.removedGrants };
}

/**
 * The owner's edit on the tasks page: the description and the brief only. The schedule, time
 * zone and tools are changed in chat, where they are checked against the catalog. Built on the
 * stored task, so the rest can't change; then `updateOwnTask`, grants removed as for any change.
 */
export async function editOwnTaskText(
  name: string,
  text: { description: string; brief: string },
  version: string,
): Promise<OwnTaskUpdate | { ok: false; error: "built_in" }> {
  const current = await ownTaskRepo.get(name);
  if (!current)
    return isBuiltInName(name)
      ? { ok: false, error: "built_in" }
      : { ok: false, error: "not_found" };
  const { version: _v, createdAt: _c, updatedAt: _u, ...definition } = current;
  return updateOwnTask({ ...definition, ...text }, version);
}

export type OwnTaskDeletion =
  | { ok: true; runs: number }
  | { ok: false; error: "not_found" | "built_in" }
  | { ok: false; error: "run_open"; runId: string };

/**
 * Delete one of the owner's tasks and everything under its name: its runs, their records and
 * their conversations in both stores, its setting and grants. What the runs wrote to the ledger
 * stays. Refused while a run is open. Checkpoints first, as deleting a chat does: a failure
 * there leaves the rest in place. See docs/TASKS.md.
 */
export async function deleteOwnTask(name: string): Promise<OwnTaskDeletion> {
  if (!(await ownTaskRepo.get(name))) {
    return { ok: false, error: isBuiltInName(name) ? "built_in" : "not_found" };
  }
  const open = await taskRepo.findOpenRun(name);
  if (open) return { ok: false, error: "run_open", runId: open.id };
  const threadIds = await taskRepo.listRunThreadIds(name);
  // Read before they go: the files its runs' conversations and writes referenced.
  const fileKeys = await fileKeysOfRunWrites(await taskRepo.listRunIds(name));
  for (const threadId of threadIds) fileKeys.push(...(await fileKeysOfThread(threadId)));
  for (const threadId of threadIds) {
    await deleteThreadCheckpoints(threadId);
  }
  const removed = await ownTaskRepo.removeWithRuns(name);
  if (removed.status === "run_open") return { ok: false, error: "run_open", runId: removed.runId };
  if (removed.status === "not_found") return { ok: false, error: "not_found" };
  void releaseFiles(fileKeys, "deleting a task");
  await refreshOwnTasks();
  return { ok: true, runs: removed.runs };
}
