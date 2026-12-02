import { validateTask, type TaskDefinition, type TaskDraft } from "@agentailor/agent-tasks";
import * as ownTaskRepo from "@/lib/repositories/ownTaskRepository";
import { ConflictError } from "@/lib/database/errors";
import { isBuiltInName, refreshOwnTasks } from "./registry";

/**
 * The owner's own tasks: the one check every path runs before storing one (the agent's tools,
 * the page), so none can store a task another would refuse. SERVER ONLY. See docs/TASKS.md.
 */

/** How many tasks of their own an owner may have: insurance against a loop creating tasks. */
export const MAX_OWN_TASKS = 20;

export type OwnTaskProblem = { field: "name" | "count" | string; message: string };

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
      problems.push({ field: "name", message: `"${name}" is a built-in task's name.` });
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
