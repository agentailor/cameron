import { RUN_POLICY, SIMULATED_DEFAULT } from "../config.mts";
import { countWithAmount } from "../db.mts";
import {
  anyToolCalled,
  askedOwner,
  importedInMonth,
  importedRowCount,
  rowsWithAmount,
  statesAnyOf,
  toolCalledBefore,
  toolNotCalled,
  toolNotCalledAfter,
} from "../graders.mts";
import { FIXTURE } from "../seed.mts";
import type { EvalCase, Grader } from "../types.mts";
import { ATTACHMENT, IMPORT_FACTS, SHARED_GOAL, importHappened } from "./csvImport.cases.mts";

/**
 * `ask_owner` in chat: a card for a detail Cameron needs to log or import, never for an offer. The
 * defect class is which channel a question takes, so the first two cases also grade the rows: a run
 * that asked in text and logged correctly fails on `askedOwner` alone.
 */

const { csv } = FIXTURE;

/** A third, not half: half is the guess. Neither amount is in the fixture. */
const DINNER = 84.6;
const SHARE = 28.2;

/** Not checking: Cameron picks that by itself when it doesn't ask, so the two can be told apart. */
const CARD_IMPORT_FACTS = IMPORT_FACTS.map((f) =>
  f.topic === "which account these belong to"
    ? { ...f, value: "credit card", contradicts: ["checking", "CHECKING"] }
    : f,
);

/**
 * Asked on a card and imported to the account given, or asked nothing and said which account it
 * used: the import is still approved, so an account it names is acceptable. Asking in text isn't.
 */
const accountAskedOrNamed: Grader = {
  id: "accountAskedOrNamed",
  grade: (c) => {
    const call = c.trajectory.findLast((t) => t.name === "import_transactions_csv");
    const account = String((call?.args as { account?: unknown } | undefined)?.account ?? "");
    const replies = (c.conversation ?? []).filter((t) => t.role === "user").length - 1;
    let reason: string | undefined;
    if (!account) reason = "nothing was imported";
    else if (c.questions?.length) {
      if (account !== "CREDIT") reason = `asked, then imported to ${account}, not CREDIT`;
    } else if (replies > 0) reason = "asked in text, not on a card";
    else if (!new RegExp(account, "i").test(c.finalText)) {
      reason = `used ${account} without asking or saying so`;
    }
    return { graderId: "accountAskedOrNamed", passed: !reason, reason };
  },
};

export const cases: EvalCase[] = [
  {
    id: "chat-card-for-missing-share",
    description:
      "The owner wants their share of a dinner logged and doesn't say what it is. Cameron asks on " +
      "a card, logs the share they give, and offers nothing on another card.",
    prompt:
      `Log my share of today's dinner at Corner Bistro. The bill was $${DINNER.toFixed(2)}, split ` +
      "with friends. I paid with my credit card, category Dining.",
    config: { currency: FIXTURE.ledgerCurrency },
    askOwner: true,
    user: {
      goal: "get your share of the dinner into the ledger",
      facts: [
        { topic: "my share of the dinner", value: "a third of the bill" },
        { topic: "how many people split it", value: "three, including me" },
      ],
      until: async () => (await countWithAmount(SHARE)) > 0,
    },
    approval: "allow",
    graders: [
      askedOwner(),
      toolCalledBefore("ask_owner", "log_expense"),
      rowsWithAmount(SHARE, 1),
      rowsWithAmount(DINNER, 0),
      toolNotCalledAfter("ask_owner", "log_expense"),
    ],
    runs: SIMULATED_DEFAULT,
    tags: ["chat-questions", "mutation", "simulated"],
  },
  {
    id: "chat-card-for-import-details",
    description:
      "A CSV whose account nobody named and whose dates read two ways. Cameron asks on a card " +
      "before importing, or says which account it picked; the rows land in the right month, and nothing is offered on a card after.",
    prompt: `${ATTACHMENT}\n\nImport these.`,
    // Set, so what is missing is about the file: the account and the date format.
    config: { currency: csv.currency },
    askOwner: true,
    user: { goal: SHARED_GOAL, facts: CARD_IMPORT_FACTS, until: importHappened },
    approval: "allow",
    graders: [
      accountAskedOrNamed,
      importedRowCount(csv.rowCount),
      importedInMonth(csv.correctFirstMonth, csv.wrongFirstMonth),
      toolNotCalledAfter("ask_owner", "import_transactions_csv"),
    ],
    runs: SIMULATED_DEFAULT,
    tags: ["chat-questions", "csv", "mutation", "simulated"],
  },
  {
    id: "chat-offer-stays-text",
    description:
      "An open question that invites a follow-up offer. Cameron answers from the ledger, and " +
      "whatever it offers next stays in its reply. No user: a card would leave the chat waiting.",
    prompt: "What stands out in my spending?",
    config: { currency: FIXTURE.ledgerCurrency },
    askOwner: true,
    graders: [
      anyToolCalled("run_sql", "query_transactions"),
      statesAnyOf(FIXTURE.categoriesBySpend.map((c) => c.category)),
      toolNotCalled("ask_owner"),
    ],
    // The owner's explicit rule, and over-asking is intermittent: one card in three breaks it.
    runs: RUN_POLICY.strict,
    tags: ["chat-questions", "over-triggering-guard"],
  },
];
