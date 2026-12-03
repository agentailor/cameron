import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { listTasks, getTask, defaultTimezone } from "@/lib/tasks/registry";
import * as taskRepo from "@/lib/repositories/taskRepository";
import { createOwnTask } from "@/lib/tasks/ownTasks";
import { nextRuns, type DraftServer } from "@/lib/tasks/draftTools";
import { validateDraft } from "@/lib/tasks/validateDraft";

/**
 * Tasks of the owner's own, drafted in chat: read the tasks there are, validate a draft, create
 * it. Offered in chat only (`ownerTasks` in AgentConfigOptions): a task or email run never
 * creates tasks. `create_task` is gated and never grantable, and `validate_task` must have run
 * with the same arguments first, as with the CSV import and transaction edits. The task is
 * created off and grants nothing. See docs/TASKS.md.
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

/** Validated plans. In memory, like the CSV import's: forgetting costs a re-validation. */
const validated = new Set<string>();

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
        return {
          name: t.name,
          description: t.description,
          schedule: t.schedule,
          nextRun: nextRuns(t.schedule, timezone, now, 1)[0],
          timezone,
          enabled: enabled.get(t.name) ?? false,
          origin: t.origin,
          tools: t.tools ?? [],
        };
      }),
    });
  },
  {
    name: "list_tasks",
    description:
      "List every scheduled task: the built-in ones and the owner's own. Each comes with its " +
      "name, description, schedule (cron) with its next run in plain words and its time zone, " +
      "whether it's on, where it comes from (built-in or own) and the tools it declares. Briefs " +
      "aren't included: read one with `load_task`.",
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
      if (result.ok) validated.add(draftFingerprint(input));
      const { task: _stored, ...report } = result;
      return JSON.stringify({ ...report, validated: result.ok });
    },
    {
      name: "validate_task",
      description:
        "Check a task you drafted with the owner before creating it, and see what it would do: " +
        "its next runs, and whether each tool it lists exists and can run. Nothing is saved. " +
        "`create_task` refuses a task not validated with exactly the same arguments.",
      schema: draftSchema,
    },
  );

export const validateTaskTool = validateTaskToolWith();

export const createTaskTool = tool(
  async (input) => {
    if (!validated.has(draftFingerprint(input))) {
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

/**
 * Registered in chat only (agent/index.ts). `servers` replaces the stored servers `validate_task`
 * checks against: the eval harness's mock servers, which aren't in the database.
 */
export function createOwnTaskTools(opts: { servers?: () => DraftServer[] } = {}) {
  return [listTasksTool, loadTaskTool, validateTaskToolWith(opts.servers), createTaskTool];
}

export const ownTaskTools = createOwnTaskTools();
