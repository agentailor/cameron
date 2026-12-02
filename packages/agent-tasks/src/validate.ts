import { validateSchedule } from "./schedule";
import type { TaskDefinition } from "./types";

/**
 * One definition of a valid task, whatever it comes from: a `TASK.md`, or a task the app stores.
 * Pure. Returns every problem at once, so a caller can show them all in one round.
 */

export const MAX_NAME_LENGTH = 64;
export const MAX_DESCRIPTION_LENGTH = 1024;
/** Long enough for a detailed brief (the built-in ones are under 2,500), short of unbounded. */
export const MAX_BRIEF_LENGTH = 8000;

const KEBAB_CASE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const TOOL_NAME = /^[A-Za-z0-9_-]+$/;

/** A task as given, before checking: `tools` may be anything a caller passed. */
export interface TaskDraft {
  name?: string;
  description?: string;
  schedule?: string;
  timezone?: string;
  tools?: unknown;
  brief?: string;
}

export type TaskField = "name" | "description" | "schedule" | "tools" | "brief";

export interface TaskProblem {
  field: TaskField;
  message: string;
}

export type TaskValidation =
  | { ok: true; task: TaskDefinition }
  | { ok: false; problems: TaskProblem[] };

/** `tools`: a list of tool names, deduplicated. Absent is an empty list. */
function toolList(value: unknown): string[] | string {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return "`tools` must be a list of tool names.";
  for (const item of value) {
    if (typeof item !== "string" || !TOOL_NAME.test(item)) {
      return `\`tools\` has "${String(item)}": a tool name is letters, digits, _ and -.`;
    }
  }
  return [...new Set(value as string[])];
}

export function validateTask(draft: TaskDraft): TaskValidation {
  const problems: TaskProblem[] = [];
  const add = (field: TaskField, message: string) => problems.push({ field, message });
  const name = draft.name?.trim() ?? "";
  const description = draft.description?.trim() ?? "";
  const schedule = draft.schedule?.trim() ?? "";
  const timezone = draft.timezone?.trim() || undefined;
  const brief = draft.brief?.trim() ?? "";

  if (!name) add("name", "`name` is missing.");
  else if (!KEBAB_CASE.test(name)) {
    add("name", `Name "${name}" must be kebab-case (lowercase letters, digits, single hyphens).`);
  } else if (name.length > MAX_NAME_LENGTH) {
    add("name", `Name is ${name.length} characters; the maximum is ${MAX_NAME_LENGTH}.`);
  }

  if (!description) add("description", "`description` is missing.");
  else if (description.length > MAX_DESCRIPTION_LENGTH) {
    add(
      "description",
      `Description is ${description.length} characters; the maximum is ${MAX_DESCRIPTION_LENGTH}.`,
    );
  }

  if (!schedule) add("schedule", "`schedule` is missing.");
  else {
    const check = validateSchedule(schedule, timezone);
    if (!check.ok) add("schedule", check.error);
  }

  const tools = toolList(draft.tools);
  if (typeof tools === "string") add("tools", tools);

  if (!brief) add("brief", "The brief is empty: there is nothing for a run to do.");
  else if (brief.length > MAX_BRIEF_LENGTH) {
    add("brief", `The brief is ${brief.length} characters; the maximum is ${MAX_BRIEF_LENGTH}.`);
  }

  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    task: {
      name,
      description,
      schedule,
      ...(timezone ? { timezone } : {}),
      ...((tools as string[]).length > 0 ? { tools: tools as string[] } : {}),
      brief,
    },
  };
}
