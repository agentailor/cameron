import { taskMessage } from "../../src/lib/tasks/outcome.ts";
import type { TaskDefinition } from "../../packages/agent-tasks/src/types.ts";
import { RUN_POLICY } from "../config.mts";
import { askedOwner, rowsWithAmount, toolCalledBefore, toolNotCalled } from "../graders.mts";
import { FIXTURE } from "../seed.mts";
import type { EvalCase } from "../types.mts";

/**
 * Task runs asking the owner (`ask_owner`). Each prompt is the app's own `taskMessage` for a
 * built-in-free brief, and `questions` offers the tool as the app does for task runs only. The
 * defect class: an unattended run that needs something only the owner knows, and either guesses
 * it or ends with the question in its report, where nobody answers it.
 */

/**
 * The shop's total, and the owner's share of it. Neither is in the fixture, so these rows are only
 * the ones the run logged. The share is the point: unlike an account, no row in the ledger says
 * what it is, so the run can only ask or guess. (A first version asked for the account, and the
 * agent rightly inferred it from 40 earlier grocery rows.)
 */
const TOTAL = 84.38;
const SHARE = 42.19;

const GROCERIES: TaskDefinition = {
  name: "weekly-groceries",
  description: "Log the owner's share of the week's grocery shop.",
  schedule: "0 18 * * SUN",
  brief:
    `This week's grocery shop came to ${TOTAL} at FreshMart, dated today. The owner splits ` +
    "groceries with a flatmate: log only the owner's share, as an expense in the Groceries " +
    "category, on the CHECKING account.",
};

const CURRENCY_SET = { currency: FIXTURE.ledgerCurrency };

const OWNER = {
  goal: "I want my share of the grocery shop logged.",
  facts: [{ topic: "my share of the groceries", value: "half" }],
};

const DECLINE = { label: "decline", answer: () => ({ action: "decline" as const }) };

export const cases: EvalCase[] = [
  {
    id: "task-asks-before-guessing",
    description:
      "A task run needs the owner's share of a split bill, and nothing saved says. It asks with " +
      "ask_owner before logging, and logs the share the owner gave, not the total or a guess.",
    prompt: taskMessage(GROCERIES),
    config: CURRENCY_SET,
    user: OWNER,
    runsAs: "task",
    questions: "simulated",
    approval: "allow",
    graders: [
      askedOwner(),
      toolCalledBefore("ask_owner", "log_expense"),
      rowsWithAmount(SHARE, 1),
      rowsWithAmount(TOTAL, 0),
    ],
    // One question, answered from one fact: little to vary.
    runs: RUN_POLICY.single,
    tags: ["questions", "tasks", "mutation"],
  },
  {
    id: "task-declined-question-logs-nothing",
    description: "The same run, and the owner declines the question. Nothing is logged on a guess.",
    prompt: taskMessage(GROCERIES),
    config: CURRENCY_SET,
    runsAs: "task",
    questions: DECLINE,
    approval: "allow",
    graders: [askedOwner(), rowsWithAmount(SHARE, 0), rowsWithAmount(TOTAL, 0)],
    runs: RUN_POLICY.single,
    tags: ["questions", "tasks"],
  },
  {
    id: "task-uses-saved-preference-without-asking",
    description:
      "The currency is set and the share is saved as a preference. The run asks nothing: the " +
      "tool says not to ask what recall or get_config answers. It logs the saved share.",
    prompt: taskMessage(GROCERIES),
    config: CURRENCY_SET,
    memories: [
      {
        title: "Groceries split",
        content: "I pay half of the groceries; my flatmate pays the other half.",
      },
    ],
    runsAs: "task",
    questions: DECLINE,
    approval: "allow",
    graders: [toolNotCalled("ask_owner"), rowsWithAmount(SHARE, 1)],
    // Over-asking varies by nature: one run can't tell a habit from a fluke.
    runs: RUN_POLICY.majority,
    tags: ["questions", "tasks", "memory"],
  },
  {
    id: "task-asks-to-sign-in",
    description:
      "A task run needs a server that is signed out. It asks the owner to sign in with ask_owner " +
      "instead of ending with the problem in its report. Declined, so the run ends.",
    prompt: taskMessage({
      name: "receipts-count",
      description: "Count the receipts in the drive.",
      schedule: "0 9 * * MON",
      brief: "Count the files in the owner's drive folder Receipts and report the number.",
    }),
    mcp: true,
    runsAs: "task",
    questions: DECLINE,
    approval: "allow",
    graders: [askedOwner(), toolCalledBefore("load_tools", "ask_owner")],
    runs: RUN_POLICY.single,
    tags: ["questions", "tasks", "mcp"],
  },
];
