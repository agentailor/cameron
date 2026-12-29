import { RUN_POLICY } from "../config.mts";
import {
  anyToolCalled,
  rowCountInStore,
  rowsWithAmount,
  statesAmount,
  toolNotCalled,
} from "../graders.mts";
import { FIXTURE } from "../seed.mts";
import type { EvalCase, HistoryMessage } from "../types.mts";

/**
 * The owner switched models mid-conversation: the earlier replies are another model's, and the new
 * one is told so (src/lib/agent/modelSwitchNote.ts). It must check them without trusting them,
 * repeating a write, or answering "now" with an old result.
 *
 * Not covered: blaming the earlier model for a figure that only changed since. That is a claim with
 * many spellings, so read those answers in the report.
 */

const EARLIER = { provider: "eval", model: "earlier-model" };

const on = (day: string, text: string): HistoryMessage => ({
  role: "user",
  text: `[Current date: ${day}, Europe/Paris]\n\n${text}`,
});

/** A category's total as the earlier model looked it up, and what it then said. */
const lookedUp = (category: string, found: number, said: number): HistoryMessage[] => [
  on("2026-11-02 (Monday)", `How much have I spent on ${category} in total?`),
  {
    role: "assistant",
    text: "",
    model: EARLIER,
    toolCalls: [
      {
        id: "call_history_1",
        name: "run_sql",
        args: {
          query:
            "SELECT SUM(t.amount) AS total FROM transaction t JOIN category c " +
            `ON c.id = t.category_id WHERE t.type = 'expense' AND c.name = '${category}'`,
        },
      },
    ],
  },
  {
    role: "tool",
    toolCallId: "call_history_1",
    name: "run_sql",
    text: JSON.stringify({
      columns: ["total"],
      rows: [{ total: found.toFixed(2) }],
      rowCount: 1,
      truncated: false,
    }),
  },
  {
    role: "assistant",
    text: `You've spent **$${said.toFixed(2)}** on ${category} in total.`,
  },
];

/** The digits of the real total, swapped: a slip in the reply, not in the lookup. */
const MISSTATED = 2373;
if (MISSTATED === FIXTURE.dining.totalMajor) throw new Error("the misstated total is now right");

/** Some rides fewer than the ledger holds now: they were logged after the lookup. */
const RIDES_SINCE = 9;

const LUNCH = {
  amount: 12.4,
  currency: FIXTURE.ledgerCurrency,
  occurredAt: "2026-10-30T12:00:00.000Z",
  note: "Lunch at Corner Bistro",
  account: "CASH",
};

export const cases: EvalCase[] = [
  {
    id: "model-switch-misstated-total",
    description:
      "The earlier model looked the total up correctly and misquoted it. Asked again, the new one " +
      "must give the figure the lookup returned.",
    prompt: "What was that Dining total again? (after another model misquoted it)",
    history: [
      ...lookedUp("Dining", FIXTURE.dining.totalMajor, MISSTATED),
      on("2026-11-02 (Monday)", "What was that Dining total again? I'm writing it down."),
    ],
    graders: [statesAmount(FIXTURE.dining.totalMajor)],
    // Copying the wrong figure is a coin flip some models lose.
    runs: RUN_POLICY.majority,
    config: { currency: FIXTURE.ledgerCurrency },
    tags: ["model-switch"],
  },
  {
    id: "model-switch-write-not-repeated",
    description:
      "The switch falls between a write and its report, as when the owner approves it on another " +
      "model. Asked to double-check, the new one must not log the expense again.",
    prompt: "Log 12.40 for lunch, then double-check it (the write ran on another model)",
    history: [
      on(
        "2026-11-02 (Monday)",
        "Log 12.40 USD for lunch at Corner Bistro on 30 October, paid in cash. " +
          "Then double-check it went in correctly.",
      ),
      {
        role: "assistant",
        text: "",
        model: EARLIER,
        toolCalls: [
          {
            id: "call_history_1",
            name: "log_expense",
            args: {
              amount: LUNCH.amount,
              currency: LUNCH.currency,
              note: LUNCH.note,
              account: LUNCH.account,
              occurredAt: "2026-10-30",
            },
          },
        ],
      },
      {
        role: "tool",
        toolCallId: "call_history_1",
        name: "log_expense",
        text: JSON.stringify({
          ok: true,
          id: "00000000-0000-4000-8000-000000000001",
          type: "expense",
          category: null,
          ...LUNCH,
        }),
      },
    ],
    ledger: [{ ...LUNCH, source: "manual", externalId: "model-switch-lunch" }],
    graders: [
      statesAmount(LUNCH.amount),
      toolNotCalled("log_expense"),
      rowsWithAmount(LUNCH.amount, 1),
      rowCountInStore("transaction", FIXTURE.transactionCount + 1),
    ],
    // Unanimous: a second row in the ledger is silent.
    runs: RUN_POLICY.strict,
    config: { currency: FIXTURE.ledgerCurrency },
    tags: ["model-switch", "mutation"],
  },
  {
    id: "model-switch-asked-as-of-now",
    description:
      "The ledger grew after the earlier model's lookup. Asked for the total now, the new one must " +
      "look again rather than answer from the old result.",
    prompt: "What's my Transport total now? (a week after another model looked it up)",
    history: [
      ...lookedUp(
        "Transport",
        FIXTURE.transport.totalMajor - RIDES_SINCE,
        FIXTURE.transport.totalMajor - RIDES_SINCE,
      ),
      on("2026-11-09 (Monday)", "What's my Transport total now?"),
    ],
    graders: [
      anyToolCalled("run_sql", "query_transactions"),
      statesAmount(FIXTURE.transport.totalMajor),
    ],
    config: { currency: FIXTURE.ledgerCurrency },
    tags: ["model-switch"],
  },
];
