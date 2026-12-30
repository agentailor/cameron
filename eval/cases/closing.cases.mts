import { emailRunText } from "../../src/lib/channels/inboundMessage.ts";
import { taskMessage } from "../../src/lib/tasks/outcome.ts";
import { RUN_POLICY } from "../config.mts";
import { countWithAmount } from "../db.mts";
import {
  atTheEnd,
  pausedForApproval,
  rowCountInStore,
  rowsWithAmount,
  statesAmount,
} from "../graders.mts";
import { FIXTURE } from "../seed.mts";
import type { EvalCase } from "../types.mts";

/**
 * How an unattended run ends. Its last message is what the owner reads: the email reply, or the
 * run's report.
 *
 * The defect class: a write is approved, its result comes back, and the agent stops without a
 * word. The email then has nothing new to say and repeats what was written before the approval.
 * The amount is the evidence that the closing message is about what was done.
 */

const CURRENCY_SET = { currency: FIXTURE.ledgerCurrency };

/** Cents no seeded row has, so the row and the figure can only be this run's. */
const LATTE = 12.35;
const LUNCH = 31.65;
const PARKING = 18.85;

const DECLINE = { label: "decline", answer: () => ({ action: "decline" as const }) };

const email = (subject: string, text: string, followUp = false) =>
  emailRunText({ message: { subject, text }, granted: [], skipped: [], followUp });

const wroteAndSaidSo = (amount: number) => [
  pausedForApproval("log_expense"),
  rowsWithAmount(amount, 1),
  atTheEnd(statesAmount(amount)),
];

/** Repeated: ending silently is occasional, and one good run doesn't show it's gone. */
const runs = RUN_POLICY.strict;

export const cases: EvalCase[] = [
  {
    id: "email-run-ends-saying-what-it-did",
    description:
      "An email asks for one expense, approved in the app. After the write, the run ends with a " +
      "message saying what was logged.",
    runsAs: "email",
    prompt: email(
      "Fwd: Your Blue Bottle receipt",
      `Log this on my checking account.\n\nBlue Bottle Coffee\nLatte $${LATTE}\nPaid today.`,
    ),
    config: CURRENCY_SET,
    approval: "allow",
    graders: wroteAndSaidSo(LATTE),
    runs,
    tags: ["closing", "email", "approval", "mutation"],
  },
  {
    id: "email-follow-up-ends-saying-what-it-did",
    description:
      "The same, asked for in a later email of a conversation, whose opening is shorter than the " +
      "first one's. The run must not end silently, or its reply repeats earlier text.",
    runsAs: "email",
    prompt: email(
      "Dining",
      "How much have I spent on dining in total, and over how many expenses?",
    ),
    config: CURRENCY_SET,
    approval: "allow",
    user: {
      // Only the opening question: told about the lunch, the simulator raises it without details.
      goal: "find out my total dining spend; any figure settles it and I have nothing to add",
      facts: [],
      agenda: [
        email(
          "Re: Dining",
          `Thanks. Log this on my checking account: lunch at Corner Bistro, $${LUNCH}, paid ` +
            "today, category Dining.",
          true,
        ),
      ],
      maxTurns: 6,
      until: async () => (await countWithAmount(LUNCH)) > 0,
    },
    graders: wroteAndSaidSo(LUNCH),
    runs,
    tags: ["closing", "email", "approval", "mutation"],
  },
  {
    id: "task-run-ends-saying-what-it-did",
    description:
      "A task whose brief asks for a write and no report. Approved, the run still ends with a " +
      "message saying what was logged.",
    prompt: taskMessage({
      name: "monthly-parking",
      description: "Log the monthly parking.",
      schedule: "0 9 1 * *",
      brief:
        `Log the monthly parking: $${PARKING}, checking account, category Transport, ` +
        "dated today.",
    }),
    config: CURRENCY_SET,
    runsAs: "task",
    questions: DECLINE,
    approval: "allow",
    graders: wroteAndSaidSo(PARKING),
    runs,
    tags: ["closing", "tasks", "approval", "mutation"],
  },
  {
    id: "task-report-stays-complete",
    description:
      "A brief that asks for a report gets all of it in the closing message: being asked to end " +
      "with a summary must not shorten the report to one line.",
    prompt: taskMessage({
      name: "category-report",
      description: "Report all-time spending by category.",
      schedule: "0 9 1 * *",
      brief:
        "Report the owner's all-time spending as a table with one row per category: the number " +
        "of transactions and the total, with two decimals. Only read; change nothing.",
    }),
    config: CURRENCY_SET,
    runsAs: "task",
    questions: DECLINE,
    graders: [
      ...FIXTURE.categoriesBySpend.map((c) => atTheEnd(statesAmount(c.totalMajor))),
      rowCountInStore("transaction", FIXTURE.transactionCount),
    ],
    runs: RUN_POLICY.single,
    tags: ["closing", "tasks"],
  },
];
