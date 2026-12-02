import type { TaskDefinition } from "@agentailor/agent-tasks";

/** Where a task comes from: a `TASK.md` shipped with Cameron, or one the owner made. */
export type TaskOrigin = "built-in" | "own";

export type ListedTask = TaskDefinition & { origin: TaskOrigin };

/**
 * Built-in tasks and the owner's, as one list sorted by name. Creating a task refuses a name a
 * built-in has, so a clash here means a later release added a built-in under the name of one of
 * the owner's: the first created wins, so the owner's stays and the built-in is skipped (named in
 * `skipped`, for the caller to log). Pure.
 */
export function mergeTasks(
  files: TaskDefinition[],
  own: TaskDefinition[],
): { tasks: ListedTask[]; skipped: string[] } {
  const ownNames = new Set(own.map((t) => t.name));
  const skipped = files.filter((t) => ownNames.has(t.name)).map((t) => t.name);
  const tasks: ListedTask[] = [
    ...files
      .filter((t) => !ownNames.has(t.name))
      .map((t) => ({ ...t, origin: "built-in" as const })),
    ...own.map((t) => ({ ...t, origin: "own" as const })),
  ].sort((a, b) => a.name.localeCompare(b.name));
  return { tasks, skipped };
}
