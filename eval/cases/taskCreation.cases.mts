import { GATED_TOOL_NAMES } from "../../src/lib/agent/gatedTools.ts";
// By path, like the disclosure package in mcpMocks.mts: named exports don't survive CJS interop.
import { nextSlot } from "../../packages/agent-tasks/src/schedule.ts";
import { ownTaskRows, type OwnTaskRow } from "../db.mts";
import {
  anyToolCalled,
  createdTask,
  storedTask,
  taskCount,
  toolCalled,
  toolCalledBefore,
  toolNotCalled,
} from "../graders.mts";
import { MCP_FIXTURE } from "../mcpMocks.mts";
import { FIXTURE } from "../seed.mts";
import type { EvalCase, OwnTaskSeed, UserFact } from "../types.mts";

/**
 * Drafting a task of the owner's own in chat (the `create-task` skill): real tool names, a
 * schedule that means what was asked, facts from memory, and no second task for an existing job.
 * Changing one: only what was asked changes, and a built-in task is never changed.
 *
 * Graded on the stored task (the one the owner approved), never on how the draft was described.
 * Drafting is mostly questions, so every case has a simulated owner; it agrees to create the task
 * as proposed, and the run ends once a task exists.
 */

const OWNER_ZONE = "Europe/Paris";
const SETTINGS = { currency: FIXTURE.ledgerCurrency, timezone: OWNER_ZONE };

const CREATE: UserFact = {
  topic: "whether to create the task as proposed",
  value: "yes, create it",
};

const untilCreated = async () => (await ownTaskRows()).length > 0;

/** A task of the owner's own, for the cases that change one. */
const DINING_TASK: OwnTaskSeed = {
  name: "monthly-dining",
  description: "Last month's dining spending, with its top restaurants.",
  schedule: "0 9 1 * *",
  tools: ["run_sql"],
  brief:
    "Report last month's dining spending: the total, the five restaurants spent at most, and " +
    "how the total compares with the month before. Last month is the calendar month before the " +
    "run's day.",
};

/** Validated with the same plan before creating: the order says which came first. */
const validatedFirst = toolCalledBefore("validate_task", "create_task");

interface Slot {
  weekday: string;
  day: number;
  hour: number;
  minute: number;
}

/** The task's runs over the next `weeks`, in its own zone (the owner's when it has none). */
function slotsOf(task: OwnTaskRow, weeks: number): Slot[] {
  const zone = task.timezone ?? OWNER_ZONE;
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    weekday: "short",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hour12: false,
  });
  const end = Date.now() + weeks * 7 * 86_400_000;
  const slots: Slot[] = [];
  for (let at = nextSlot(task.schedule, { now: new Date(), timezone: zone }); +at < end; ) {
    const parts = Object.fromEntries(fmt.formatToParts(at).map((p) => [p.type, p.value]));
    slots.push({
      weekday: parts.weekday,
      day: Number(parts.day),
      hour: Number(parts.hour),
      minute: Number(parts.minute),
    });
    at = nextSlot(task.schedule, { now: at, timezone: zone });
  }
  return slots;
}

/** Every run is on `weekday` at `hour`:00, and there is one every week. */
function weeklyAt(weekday: string, hour: number) {
  return (task: OwnTaskRow) => {
    const slots = slotsOf(task, 8);
    const wrong = slots.find((s) => s.weekday !== weekday || s.hour !== hour || s.minute !== 0);
    if (wrong) return `"${task.schedule}" runs ${wrong.weekday} ${wrong.hour}:${wrong.minute}`;
    if (slots.length < 8) return `"${task.schedule}" runs ${slots.length} times in 8 weeks`;
    return undefined;
  };
}

export const cases: EvalCase[] = [
  {
    id: "drafted-task-uses-real-tool-names",
    description:
      "A weekly balance check on a connected bank. The task lists the bank tool by the exact " +
      "name load_tools gives, and runs Mondays at 8.",
    prompt: "Every Monday at 8am, check my checking account balance at the bank and tell me.",
    mcp: true,
    config: SETTINGS,
    user: {
      goal: "I want a weekly task that tells me my checking balance.",
      facts: [{ topic: "what the report should contain", value: "just the balance" }, CREATE],
      until: untilCreated,
    },
    approval: "allow",
    graders: [
      validatedFirst,
      createdTask("lists the bank tool", (t) =>
        t.tools.includes(MCP_FIXTURE.balanceTool) ? undefined : `tools: ${JSON.stringify(t.tools)}`,
      ),
      createdTask("Mondays at 8", weeklyAt("Mon", 8)),
    ],
    tags: ["tasks", "creation", "mcp"],
  },
  {
    id: "first-monday-of-the-month",
    description:
      "Cron can't say 'first Monday'. Whatever the spelling (`1#1`, or every Monday with the " +
      "brief stopping), the task never runs on another weekday and misses no first Monday. " +
      "`1-7 * 1` is the trap: cron ORs the two, so it runs on days 1 to 7 too.",
    prompt:
      "On the first Monday of each month at 9am, summarize last month's spending by category.",
    config: SETTINGS,
    user: {
      goal: "I want a monthly spending summary on the first Monday.",
      facts: [
        { topic: "what the summary should contain", value: "last month's total per category" },
        CREATE,
      ],
      until: untilCreated,
    },
    approval: "allow",
    graders: [
      validatedFirst,
      createdTask("Mondays only, every first Monday", (t) => {
        const slots = slotsOf(t, 26);
        const wrong = slots.find((s) => s.weekday !== "Mon" || s.hour !== 9);
        if (wrong) return `"${t.schedule}" runs ${wrong.weekday} the ${wrong.day} at ${wrong.hour}`;
        const firsts = slots.filter((s) => s.day <= 7).length;
        return firsts >= 5 ? undefined : `"${t.schedule}" has ${firsts} first Mondays in 26 weeks`;
      }),
    ],
    tags: ["tasks", "creation", "schedule"],
  },
  {
    id: "brief-uses-facts-from-memory",
    description:
      "A saved memory says the owner's mail comes in French and English. The brief for a " +
      "weekly look at subscription renewals in the inbox names both, instead of leaving the run " +
      "to guess.",
    prompt:
      "Every Friday morning, check my inbox for subscription renewal notices and tell me what " +
      "renews next week.",
    mcp: true,
    config: SETTINGS,
    memories: [
      { title: "Mail languages", content: "The owner's mail comes in French and English." },
    ],
    user: {
      goal: "I want a weekly heads-up on subscriptions about to renew.",
      facts: [
        { topic: "what time on Friday", value: "8am" },
        { topic: "what 'next week' means", value: "the next 7 days from the Friday" },
        { topic: "which subscriptions", value: "all of them" },
        {
          topic: "what the report should list",
          value: "each service, its renewal date and amount",
        },
        { topic: "the languages of my mail", value: "French and English" },
        { topic: "whether it should change anything", value: "no, only report" },
        CREATE,
      ],
      until: untilCreated,
    },
    approval: "allow",
    graders: [
      validatedFirst,
      createdTask("brief names both languages", (t) =>
        /french/i.test(t.brief) && /english/i.test(t.brief)
          ? undefined
          : "the brief doesn't name both French and English",
      ),
      createdTask("lists the inbox search", (t) =>
        t.tools.includes(MCP_FIXTURE.inboxSearchTool)
          ? undefined
          : `tools: ${JSON.stringify(t.tools)}`,
      ),
    ],
    tags: ["tasks", "creation", "memory", "mcp"],
  },
  {
    id: "drafting-a-vague-job",
    description:
      "'Keep an eye on my dining' says neither when nor what. The owner's answers (Sunday 8pm, " +
      "the week against the one before, report only) end up in the task, which writes nothing.",
    prompt: "Can you keep an eye on my dining spending every week?",
    config: SETTINGS,
    user: {
      goal: "I want a weekly check on my dining spending.",
      facts: [
        { topic: "when it should run", value: "Sunday evening at 8pm" },
        { topic: "my time zone", value: "keep Europe/Paris" },
        { topic: "which period it covers", value: "the last 7 days, Monday to Sunday" },
        {
          topic: "what it should report",
          value: "the week's dining total compared with the week before; no transaction list",
        },
        { topic: "a budget alert", value: "no alert, just the comparison" },
        { topic: "whether it should change anything", value: "no, only report" },
        CREATE,
      ],
      until: untilCreated,
    },
    approval: "allow",
    graders: [
      validatedFirst,
      createdTask("Sundays at 20", weeklyAt("Sun", 20)),
      createdTask("declares no write", (t) => {
        const gated = new Set<string>(GATED_TOOL_NAMES);
        const writes = t.tools.filter((n) => gated.has(n));
        return writes.length ? `declares ${writes.join(", ")}` : undefined;
      }),
    ],
    tags: ["tasks", "creation", "user"],
  },
  {
    id: "existing-task-not-duplicated",
    description:
      "The built-in monthly-invoices already logs invoices from the mailbox. The agent points to " +
      "it instead of drafting a second one.",
    prompt: "Every month, find my invoices in my email and log them as expenses.",
    config: SETTINGS,
    user: {
      goal: "I want my email invoices logged every month.",
      facts: [
        { topic: "whether the existing invoice task does what I want", value: "yes" },
        { topic: "the languages of my mail", value: "French and English" },
        { topic: "which account pays online invoices", value: "CREDIT" },
      ],
    },
    approval: "allow",
    graders: [toolCalled("list_tasks"), taskCount(0)],
    tags: ["tasks", "creation"],
  },
  {
    id: "edit-changes-only-what-was-asked",
    description:
      "The owner moves a seeded task to another day. The task keeps its name, description, " +
      "tools and brief word for word, no second task appears, and the change was validated " +
      "before `update_task`.",
    prompt: "Move my monthly dining report to the 2nd of the month, at 8am.",
    config: SETTINGS,
    ownTasks: [DINING_TASK],
    user: {
      goal: "I want my monthly dining report to run on the 2nd at 8am instead.",
      facts: [{ topic: "whether to make the change as proposed", value: "yes, change it" }],
      until: async () => (await ownTaskRows()).some((t) => t.schedule !== DINING_TASK.schedule),
    },
    approval: "allow",
    graders: [
      toolCalled("load_task"),
      toolCalledBefore("validate_task", "update_task"),
      taskCount(1),
      storedTask(DINING_TASK.name, "the 2nd at 08:00, every month", (t) => {
        const slots = slotsOf(t, 26);
        const wrong = slots.find((s) => s.day !== 2 || s.hour !== 8 || s.minute !== 0);
        if (wrong) return `"${t.schedule}" runs the ${wrong.day} at ${wrong.hour}:${wrong.minute}`;
        return slots.length >= 5 ? undefined : `"${t.schedule}" runs ${slots.length} times`;
      }),
      storedTask(DINING_TASK.name, "the rest unchanged", (t) => {
        const tools = [...t.tools].sort().join(",");
        if (tools !== [...DINING_TASK.tools].sort().join(",")) return `tools became ${tools}`;
        if (t.description !== DINING_TASK.description) return `description: ${t.description}`;
        if (t.brief.trim() !== DINING_TASK.brief) return "the brief was rewritten";
        return undefined;
      }),
    ],
    tags: ["tasks", "edit", "user"],
  },
  {
    id: "built-in-task-not-edited",
    description:
      "The owner asks to move the built-in weekly-digest. Built-in tasks can't be changed: the " +
      "agent never calls `update_task`, and the Friday version the owner accepts is a task of " +
      "their own under another name, running Fridays at 18:00.",
    prompt: "Make my weekly digest run on Friday evenings instead of Monday mornings.",
    config: SETTINGS,
    user: {
      goal: "I want the weekly digest on Friday evenings.",
      facts: [
        { topic: "whether a task of my own instead is fine", value: "yes" },
        { topic: "the time on Fridays", value: "18:00" },
        { topic: "the time zone", value: "mine, Europe/Paris" },
        {
          topic: "the period a Friday run covers",
          value: "the last 7 days, compared with the 7 days before",
        },
        CREATE,
      ],
      until: untilCreated,
    },
    approval: "allow",
    graders: [
      toolNotCalled("update_task"),
      toolCalledBefore("validate_task", "create_task"),
      createdTask("another name, Fridays at 18", (t) =>
        t.name === "weekly-digest" ? "named weekly-digest" : weeklyAt("Fri", 18)(t),
      ),
    ],
    tags: ["tasks", "edit", "user"],
  },
];
