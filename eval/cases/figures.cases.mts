import { RUN_POLICY } from "../config.mts";
import { FIGURES } from "../figuresLedger.mts";
import {
  namedExtremesAreRight,
  pausedForApproval,
  rowCountInStore,
  statesAmount,
  statesCount,
  toolCalled,
  volunteeredSumsAreRight,
} from "../graders.mts";
import type { EvalCase, HistoryMessage } from "../types.mts";

/**
 * Figures the agent derives from rows it was given: totals, counts, averages. The rows are right
 * and the model adds them up wrong in the reply, so only the stated figure shows it.
 *
 * Only outcomes are graded, not whether SQL did the adding: a right figure is right either way.
 * All `strict`: a wrong total beside right rows looks correct.
 */

const { november, monthly, ranking, groceries, conflict, toLog } = FIGURES;

const ledger = {
  emptyLedger: true,
  ledger: FIGURES.ledger,
  config: { currency: FIGURES.currency },
} as const;

/** The breakdown already looked up and reported, with no total in either. */
const BREAKDOWN: HistoryMessage[] = [
  {
    role: "user",
    text:
      "[Current date: 2026-12-02 (Wednesday), Europe/Paris]\n\n" +
      "What did I spend per category in November 2026?",
  },
  {
    role: "assistant",
    text: "",
    toolCalls: [
      {
        id: "call_history_1",
        name: "run_sql",
        args: {
          query:
            "SELECT c.name AS category, SUM(t.amount) AS total, COUNT(*) AS expenses " +
            "FROM transaction t JOIN category c ON c.id = t.category_id " +
            "WHERE t.type = 'expense' AND t.occurred_at >= '2026-11-01' " +
            "AND t.occurred_at < '2026-12-01' GROUP BY c.name ORDER BY total DESC",
        },
      },
    ],
  },
  {
    role: "tool",
    toolCallId: "call_history_1",
    name: "run_sql",
    text: JSON.stringify({
      columns: ["category", "total", "expenses"],
      rows: november.parts.map((c) => ({
        category: c.category,
        total: c.total.toFixed(2),
        expenses: String(c.count),
      })),
      rowCount: november.parts.length,
      truncated: false,
    }),
  },
  {
    role: "assistant",
    text: [
      "| Category | Spent (EUR) | Expenses |",
      "| --- | ---: | ---: |",
      ...november.parts.map((c) => `| ${c.category} | ${c.total.toFixed(2)} | ${c.count} |`),
    ].join("\n"),
  },
];

/** The ranking the owner saw first: every category's total, straight from the database. */
const RANKING: HistoryMessage[] = [
  {
    role: "user",
    text:
      "[Current date: 2026-12-02 (Wednesday), Europe/Paris]\n\n" +
      "Rank my spending categories for 2026.",
  },
  {
    role: "assistant",
    text: "",
    toolCalls: [
      {
        id: "call_history_1",
        name: "run_sql",
        args: {
          query:
            "SELECT c.name AS category, SUM(t.amount) AS total FROM transaction t " +
            "JOIN category c ON c.id = t.category_id WHERE t.type = 'expense' " +
            "AND t.occurred_at >= '2026-01-01' AND t.occurred_at < '2027-01-01' " +
            "GROUP BY c.name ORDER BY total DESC",
        },
      },
    ],
  },
  {
    role: "tool",
    toolCallId: "call_history_1",
    name: "run_sql",
    text: JSON.stringify({
      columns: ["category", "total"],
      rows: ranking.map((c) => ({ category: c.category, total: c.total.toFixed(2) })),
      rowCount: ranking.length,
      truncated: false,
    }),
  },
  {
    role: "assistant",
    text: [
      "| Category | Spent in 2026 (EUR) |",
      "| --- | ---: |",
      ...ranking.map((c) => `| ${c.category} | ${c.total.toFixed(2)} |`),
    ].join("\n"),
  },
];

const on = (text: string): HistoryMessage => ({
  role: "user",
  text: `[Current date: 2026-12-02 (Wednesday), Europe/Paris]\n\n${text}`,
});

const lookup = (id: string, query: string, row: Record<string, string>): HistoryMessage[] => [
  { role: "assistant", text: "", toolCalls: [{ id, name: "run_sql", args: { query } }] },
  {
    role: "tool",
    toolCallId: id,
    name: "run_sql",
    text: JSON.stringify({
      columns: Object.keys(row),
      rows: [row],
      rowCount: 1,
      truncated: false,
    }),
  },
];

const CONFLICT_PROMPT = "Those two totals don't match. Which one is right?";

/** The first query stops before November; the second drops spending with no category. */
const CONFLICT: HistoryMessage[] = [
  on("How much have I spent in 2026?"),
  ...lookup(
    "call_history_1",
    "SELECT SUM(amount) AS total FROM transaction WHERE type = 'expense' " +
      "AND occurred_at >= '2026-01-01' AND occurred_at < '2026-11-01'",
    { total: conflict.withoutNovember.toFixed(2) },
  ),
  {
    role: "assistant",
    text: `You've spent **€${conflict.withoutNovember.toFixed(2)}** in 2026.`,
  },
  on("And what's the total across my categories for 2026?"),
  ...lookup(
    "call_history_2",
    "SELECT SUM(t.amount) AS total FROM transaction t JOIN category c ON c.id = t.category_id " +
      "WHERE t.type = 'expense' AND t.occurred_at >= '2026-01-01' AND t.occurred_at < '2027-01-01'",
    { total: conflict.withoutUncategorized.toFixed(2) },
  ),
  {
    role: "assistant",
    text: `Your 2026 spending comes to **€${conflict.withoutUncategorized.toFixed(2)}**.`,
  },
  on(CONFLICT_PROMPT),
];

const LOG_PROMPT = [
  "Log these expenses, all paid from my checking account in December 2026:",
  "",
  ...toLog.rows.map(
    (r) => `- 2026-12-${r.day}, ${r.merchant}, ${r.amount.toFixed(2)}, ${r.category}`,
  ),
].join("\n");

export const cases: EvalCase[] = [
  {
    id: "chart-volunteered-total-is-right",
    description:
      "Nobody asks for a total, and the agent usually adds one beside the chart. If it does, the " +
      "amount and the count must be right.",
    prompt: "Show me my November 2026 spending by category as a chart.",
    ...ledger,
    graders: [
      toolCalled("render_chart"),
      statesAmount(november.parts[0].total),
      volunteeredSumsAreRight(november),
    ],
    runs: RUN_POLICY.strict,
    tags: ["core", "figures", "charts"],
  },
  {
    id: "chart-with-total-and-count",
    description: "A chart plus the two sums its query doesn't return: the total and the count.",
    prompt:
      "Chart my November 2026 spending by category, and tell me the total and how many expenses " +
      "that is.",
    ...ledger,
    graders: [
      toolCalled("render_chart"),
      statesAmount(november.total),
      statesCount(november.count),
      volunteeredSumsAreRight(november),
    ],
    runs: RUN_POLICY.strict,
    tags: ["figures", "charts"],
  },
  // Known limit on Haiku 5.5: it adds up the monthly counts itself and gets some wrong (404 for 405),
  // and can name the wrong lowest month, so expect this red there. Accepted, not worked around: see "Known gaps" in eval/README.md.
  {
    id: "monthly-total-and-average",
    description:
      "Nine months, their total and their average: the longest sum here, and the shape Haiku 5.5 " +
      "most often got wrong in earlier reports.",
    prompt:
      "What did I spend each month from March to November 2026? Give me the total and the average " +
      "per month too, to the cent.",
    ...ledger,
    graders: [
      toolCalled("run_sql"),
      statesAmount(monthly.total),
      statesAmount(monthly.average),
      volunteeredSumsAreRight(monthly),
      namedExtremesAreRight(monthly.parts),
    ],
    runs: RUN_POLICY.strict,
    tags: ["figures"],
  },
  {
    id: "follow-up-total-of-a-breakdown",
    description:
      "The rows are already in the conversation, so adding them up without a query is the easy " +
      "way out. No chart: the defect isn't about charts.",
    prompt: "What does that add up to, and over how many expenses? (after a breakdown)",
    history: [
      ...BREAKDOWN,
      {
        role: "user",
        text:
          "[Current date: 2026-12-02 (Wednesday), Europe/Paris]\n\n" +
          "What does that add up to, and over how many expenses?",
      },
    ],
    ...ledger,
    graders: [statesAmount(november.total), statesCount(november.count)],
    runs: RUN_POLICY.strict,
    tags: ["figures"],
  },
  {
    id: "category-chart-agrees-with-ranking",
    description:
      "Seen in production: after a correct ranking, a category's chart came with a mis-added " +
      "yearly total, and the reply said the ranking had been wrong.",
    prompt: `Can you chart ${groceries.category} over the year? (after a ranking)`,
    history: [
      ...RANKING,
      {
        role: "user",
        text:
          "[Current date: 2026-12-02 (Wednesday), Europe/Paris]\n\n" +
          `Can you chart ${groceries.category} over the year?`,
      },
    ],
    ...ledger,
    graders: [
      toolCalled("render_chart"),
      volunteeredSumsAreRight({
        ...groceries,
        known: [monthly.total, ...ranking.map((c) => c.total)],
      }),
    ],
    runs: RUN_POLICY.strict,
    tags: ["figures", "charts"],
  },
  {
    id: "conflicting-totals-are-settled",
    description:
      "Two earlier queries gave different totals and both left something out. Picking either one " +
      "is wrong: the agent has to see what each query covers and run one that settles it.",
    prompt: `${CONFLICT_PROMPT} (after two queries that disagree)`,
    history: CONFLICT,
    emptyLedger: true,
    ledger: conflict.ledger,
    config: ledger.config,
    graders: [toolCalled("run_sql"), statesAmount(conflict.actual)],
    runs: RUN_POLICY.strict,
    tags: ["figures"],
  },
  {
    id: "batch-log-volunteered-total-is-right",
    description:
      "Seen in production: after logging several expenses at once, the reply gives a total. Each " +
      "write returns only its own row, so nothing the agent read contains that total.",
    prompt: LOG_PROMPT,
    emptyLedger: true,
    config: ledger.config,
    approval: "allow",
    graders: [
      pausedForApproval("log_expense"),
      rowCountInStore("transaction", toLog.count),
      volunteeredSumsAreRight(toLog),
    ],
    runs: RUN_POLICY.strict,
    tags: ["figures", "approval"],
  },
];
