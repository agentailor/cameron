import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { listTasks, getTask, defaultTimezone } from "@/lib/tasks/registry";
import * as taskRepo from "@/lib/repositories/taskRepository";
import { createOwnTask, updateOwnTask } from "@/lib/tasks/ownTasks";
import { nextRuns, type DraftServer } from "@/lib/tasks/draftTools";
import { validateDraft } from "@/lib/tasks/validateDraft";

/**
 * Tasks of the owner's own, drafted in chat: read the tasks there are, validate a draft, create
 * or change it. Offered in chat only (`ownerTasks` in AgentConfigOptions): a task or email run
 * never creates or changes tasks. `create_task` and `update_task` are gated and never grantable,
 * and `validate_task` must have run with the same arguments first, as with the CSV import and
 * transaction edits. A task is created off and grants nothing; a change removes its grants. See
 * docs/TASKS.md.
 */

const draftSchema = z.object({
  name: z.string().describe("Kebab-case, unique among tasks (e.g. 'monthly-dining')"),
  description: z.string().describe("One line saying what the task does"),
  schedule: z
    .string()
    .describe("Five-field cron, e.g. '0 9 1 * *' for 09:00 on the 1st of each month"),
  timezone: z
    .string()
    .optional()
    .describe("IANA time zone, e.g. 'Europe/Paris'. Omit to use the owner's"),
  tools: z
    .array(z.string())
    .optional()
    .describe(
      "Every connected-server tool the brief relies on, by its exact name from load_tools, and " +
        "each built-in write it makes",
    ),
  brief: z
    .string()
    .describe("What a run does, written for the agent that will run it while the owner is away"),
});

type Draft = z.infer<typeof draftSchema>;

/** The plan as the server compares it: trimmed, tools as a set, no empty optional fields. */
export function draftFingerprint(draft: Draft): string {
  return JSON.stringify({
    name: draft.name.trim(),
    description: draft.description.trim(),
    schedule: draft.schedule.trim(),
    timezone: draft.timezone?.trim() || null,
    tools: [...new Set(draft.tools ?? [])].sort(),
    brief: draft.brief.trim(),
  });
}

/**
 * Validated plans → what they were validated as: a new task, or a change to the task at
 * `version`. In memory, like the CSV import's: forgetting costs a re-validation.
 */
const validated = new Map<string, { edit: false } | { edit: true; version: string }>();

export const listTasksTool = tool(
  async () => {
    const [tasks, settings, zone] = await Promise.all([
      listTasks(),
      taskRepo.listSettings(),
      defaultTimezone(),
    ]);
    const enabled = new Map(settings.map((s) => [s.taskName, s.enabled]));
    const now = new Date();
    return JSON.stringify({
      tasks: tasks.map((t) => {
        const timezone = t.timezone ?? zone;
        // On: it runs on its schedule. Off: only the owner's Run now starts it.
        const isOn = enabled.get(t.name) ?? false;
        return {
          name: t.name,
          description: t.description,
          schedule: t.schedule,
          nextRun: isOn ? nextRuns(t.schedule, timezone, now, 1)[0] : null,
          timezone,
          enabled: isOn,
          origin: t.origin,
          tools: t.tools ?? [],
        };
      }),
    });
  },
  {
    name: "list_tasks",
    description:
      "List every scheduled task: the ones that ship with Cameron (origin `built-in`, shown to " +
      "the owner as recommended) and the owner's own. Each comes with its name, description, " +
      "schedule (cron), its time zone, whether it's on, where it comes from and the tools it " +
      "declares. `enabled` true means it runs on its schedule, and `nextRun` (plain words) is " +
      "when; false means it never runs by itself, only when the owner presses Run now, and " +
      "`nextRun` is null. Briefs aren't included: read one with `load_task`.",
    schema: z.object({}),
  },
);

export const loadTaskTool = tool(
  async (input) => {
    const task = await getTask(input.name);
    if (!task) {
      return JSON.stringify({
        ok: false,
        error: "unknown_task",
        message: `No task is named "${input.name}". See \`availableTasks\` for the real names.`,
        availableTasks: (await listTasks()).map((t) => t.name),
      });
    }
    return JSON.stringify({ ok: true, task });
  },
  {
    name: "load_task",
    description:
      "Read one task in full, brief included, by its name as `list_tasks` gives it. Read it " +
      "before changing a task.",
    schema: z.object({ name: z.string().describe("The task's name, as list_tasks gives it") }),
  },
);

const validateTaskToolWith = (servers?: () => DraftServer[]) =>
  tool(
    async (input) => {
      const result = await validateDraft(input, { servers: servers?.() });
      if (result.ok) {
        validated.set(
          draftFingerprint(input),
          result.edit ? { edit: true, version: result.edit.version } : { edit: false },
        );
      }
      const { task: _stored, edit, ...report } = result;
      return JSON.stringify({
        ...report,
        ...(edit ? { edit: true, changes: edit.changes, removesGrants: edit.removesGrants } : {}),
        validated: result.ok,
      });
    },
    {
      name: "validate_task",
      description:
        "Check a task you drafted with the owner before creating or changing it, and see what it " +
        "would do: its next runs, and whether each tool it lists exists and can run. If the name " +
        "is one of the owner's own tasks, the draft is checked as a change to it, and the result " +
        "lists what changes and the grants the change removes. Nothing is saved. `create_task` " +
        "and `update_task` refuse a draft not validated with exactly the same arguments.",
      schema: draftSchema,
    },
  );

export const validateTaskTool = validateTaskToolWith();

export const createTaskTool = tool(
  async (input) => {
    const validation = validated.get(draftFingerprint(input));
    if (validation?.edit) {
      return JSON.stringify({
        ok: false,
        error: "is_a_change",
        message: `"${input.name}" is one of the owner's tasks. To change it, use update_task with these arguments; nothing was created.`,
      });
    }
    if (!validation) {
      return JSON.stringify({
        ok: false,
        error: "validation_required",
        message:
          "This task wasn't validated with these exact arguments. Call validate_task with them " +
          "first; nothing was created.",
      });
    }
    const created = await createOwnTask(input);
    if (!created.ok) {
      return JSON.stringify({
        ok: false,
        error: "invalid_task",
        message: "The task can't be created as it is. Nothing was created.",
        problems: created.problems,
      });
    }
    return JSON.stringify({ ok: true, name: created.task.name, enabled: false });
  },
  {
    name: "create_task",
    description:
      "Create the task, with exactly the arguments you validated. The owner approves it on a " +
      "card showing the validation. It is created off and grants nothing: it runs only once the " +
      "owner turns it on, and they grant tools on its page. Afterwards, tell them they can try " +
      "it with Run now from that page.",
    schema: draftSchema,
  },
);

export const updateTaskTool = tool(
  async (input) => {
    const validation = validated.get(draftFingerprint(input));
    if (!validation?.edit) {
      return JSON.stringify({
        ok: false,
        error: "validation_required",
        message:
          "This change wasn't validated with these exact arguments. Call validate_task with them " +
          "first; nothing was changed.",
      });
    }
    const updated = await updateOwnTask(input, validation.version);
    if (updated.ok) {
      return JSON.stringify({
        ok: true,
        name: updated.task.name,
        removedGrants: updated.removedGrants,
      });
    }
    if (updated.error === "invalid") {
      return JSON.stringify({
        ok: false,
        error: "invalid_task",
        message: "The change can't be made as it is. Nothing was changed.",
        problems: updated.problems,
      });
    }
    if (updated.error === "stale") {
      return JSON.stringify({
        ok: false,
        error: "stale",
        message:
          "The task changed after you validated this change, so the preview no longer matches. " +
          "Read it again with load_task, redo the change and validate again; nothing was changed.",
      });
    }
    return JSON.stringify({
      ok: false,
      error: "unknown_task",
      message: `No task of the owner's is named "${input.name}" any more; nothing was changed.`,
    });
  },
  {
    name: "update_task",
    description:
      "Change one of the owner's own tasks, with exactly the arguments you validated: the " +
      "complete definition, under the same name. The owner approves it on a card showing what " +
      "changes. A change removes every grant the task had; the owner grants tools again on its " +
      "page. If the task changed since you validated, this returns `stale`: read it again with " +
      "`load_task`, redo the change and validate again.",
    schema: draftSchema,
  },
);

/**
 * Registered in chat only (agent/index.ts). `servers` replaces the stored servers `validate_task`
 * checks against: the eval harness's mock servers, which aren't in the database.
 */
export function createOwnTaskTools(opts: { servers?: () => DraftServer[] } = {}) {
  return [
    listTasksTool,
    loadTaskTool,
    validateTaskToolWith(opts.servers),
    createTaskTool,
    updateTaskTool,
  ];
}

export const ownTaskTools = createOwnTaskTools();
