import { join } from "node:path";
import { loadTasks, type TaskDefinition } from "@agentailor/agent-tasks";
import { ownerTimezone } from "@/lib/config/timezone";
import * as ownTaskRepo from "@/lib/repositories/ownTaskRepository";
import { mergeTasks, type ListedTask } from "./mergeTasks";

/**
 * Every task: the built-in files (`tasks/<name>/TASK.md`, read once at module load like skills,
 * so adding or editing one needs a restart) and the owner's own, from the database. The owner's
 * are kept in memory and reloaded after each write to them (one process; on `globalThis`, since
 * Next.js bundles routes and instrumentation separately). SERVER ONLY.
 */

export const TASKS_DIR = join(process.cwd(), "tasks");

const FILES = loadTasks(TASKS_DIR);

for (const failure of FILES.failures) {
  console.error(`[tasks] Skipped "${failure.dir}": ${failure.error}`);
}

const OWN_KEY = Symbol.for("cameron.ownTasks");
type WithOwn = typeof globalThis & { [OWN_KEY]?: Promise<TaskDefinition[]> };

function loadOwn(): Promise<TaskDefinition[]> {
  return ownTaskRepo.list().then((rows) =>
    rows.map((row) => {
      // The stored row carries its version and dates; a definition doesn't.
      const { version: _v, createdAt: _c, updatedAt: _u, ...definition } = row;
      return definition;
    }),
  );
}

async function ownTasks(): Promise<TaskDefinition[]> {
  const g = globalThis as WithOwn;
  g[OWN_KEY] ??= loadOwn().catch((error) => {
    g[OWN_KEY] = undefined; // a failed read is retried next time, not cached
    throw error;
  });
  return g[OWN_KEY];
}

/** Reload the owner's tasks: call after creating, editing or deleting one. */
export async function refreshOwnTasks(): Promise<void> {
  const g = globalThis as WithOwn;
  g[OWN_KEY] = loadOwn();
  await g[OWN_KEY];
}

const reported = new Set<string>();

/** Built-in and own tasks, sorted by name. */
export async function listTasks(): Promise<ListedTask[]> {
  const { tasks, skipped } = mergeTasks(FILES.tasks, await ownTasks());
  for (const name of skipped) {
    if (reported.has(name)) continue;
    reported.add(name);
    console.error(
      `[tasks] Skipped the built-in task "${name}": one of the owner's tasks has that name.`,
    );
  }
  return tasks;
}

export async function getTask(name: string): Promise<ListedTask | undefined> {
  return (await listTasks()).find((t) => t.name === name);
}

/** Whether a name belongs to a built-in task file, whatever the owner has. */
export function isBuiltInName(name: string): boolean {
  return FILES.tasks.some((t) => t.name === name);
}

/** The zone a task without its own is read in: the owner's `timezone`, else the server's. */
export async function defaultTimezone(): Promise<string> {
  return (await ownerTimezone()).timezone;
}
