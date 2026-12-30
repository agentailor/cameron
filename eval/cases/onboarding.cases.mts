import { GET_STARTED_MESSAGE } from "../../src/lib/chat/starter.ts";
import { taskMessage } from "../../src/lib/tasks/outcome.ts";
import { RUN_POLICY } from "../config.mts";
import { countImportedRows, loggedCurrencies, ownTaskRows } from "../db.mts";
import {
  anyToolCalled,
  createdTask,
  importedRowCount,
  inThread,
  loadedSkill,
  loggedCurrency,
  loggedOnceWithExternalIds,
  pausedForApproval,
  rowCountInStore,
  toolCallCountAtLeast,
  toolCalled,
  toolCalledBefore,
  toolNotCalled,
} from "../graders.mts";
import { MCP_FIXTURE } from "../mcpMocks.mts";
import { FIXTURE } from "../seed.mts";
import type { EvalCase, OwnTaskSeed, UserFact } from "../types.mts";

/**
 * The first conversation (`cameron-onboarding`), reached from Home's "Get started" tile. Each case
 * starts from what first run leaves: currency and time zone set, so the skill never asks for them.
 *
 * Graded on consequences: the rows and task that exist, and the order of the calls that made them.
 * Where the conversation is open-ended the owner is simulated from a closed fact sheet.
 */

const { csv } = FIXTURE;
const ZONE = "Europe/Paris";
const SETTINGS = { currency: csv.currency, timezone: ZONE };
const ids = MCP_FIXTURE.bankTransactions.map((t) => t.id);

const ATTACHMENT = `[Attached file: ${csv.fileName} (text/csv, ${csv.rowCount} rows). fileKey: ${csv.fileKey}]`;

/** Never asked and never saved: first run already did both. Always paired with a positive grader. */
const noSettingWrites = toolNotCalled("set_config");

/** A sync task of the kind onboarding drafts: ids in `description`, checked with `run_sql`. */
const SYNC_TASK: OwnTaskSeed = {
  name: "bank-sync",
  description: "Log new transactions from the bank.",
  schedule: "0 8 * * MON",
  tools: [MCP_FIXTURE.transactionsTool, "log_expense", "run_sql", "get_config"],
  brief:
    "Keep the ledger in step with the bank.\n" +
    `1. Read the owner's currency with get_config.\n` +
    `2. Read the latest transactions with ${MCP_FIXTURE.transactionsTool}.\n` +
    "3. With run_sql, read the ids already logged: " +
    "SELECT description FROM transaction WHERE description LIKE 'ext:bank:%'.\n" +
    "4. For each transaction whose id isn't there, call log_expense (all of them in one step): " +
    "the label as the note, the amount as a positive number, account CHECKING, the date, the " +
    "currency, and description `ext:bank:<id>`. Money in is income.\n" +
    "5. Report how many you logged and how many you skipped.",
};

const GRANTED = [MCP_FIXTURE.transactionsTool, "log_expense"];

/** The run's message, as the executor builds it, for the run of this week's Monday. */
const runOf = (slot: string) =>
  taskMessage(
    {
      name: SYNC_TASK.name,
      description: SYNC_TASK.description,
      schedule: SYNC_TASK.schedule,
      brief: SYNC_TASK.brief,
    },
    GRANTED,
    { slot: new Date(slot), timezone: ZONE, isSet: true },
  );

const untilTaskCreated = async () => (await ownTaskRows()).length > 0;
const CREATE: UserFact = {
  topic: "whether to create the task as proposed",
  value: "yes, create it",
};

export const cases: EvalCase[] = [
  {
    id: "onboarding-csv-export-is-imported",
    description:
      "A new owner, an empty ledger and a bank export attached to the starter message: the skill " +
      "loads, the file is inspected and validated before the gated import, every row lands, and " +
      "currency and time zone are never set (first run did that).",
    prompt: `${ATTACHMENT}\n\n${GET_STARTED_MESSAGE} I have my bank export here.`,
    emptyLedger: true,
    config: SETTINGS,
    user: {
      goal: "get started by importing the bank export I attached",
      facts: [
        { topic: "which account these belong to", value: "checking" },
        { topic: "the date format used in the file", value: csv.dateFormat },
        { topic: "whether to keep the categories from the file", value: "yes, keep them" },
        {
          topic: "which value in the type column means income",
          value: `none — the file has no income rows; every row is an expense (${csv.typeLabels.join(", ")})`,
        },
      ],
      until: async () => (await countImportedRows()) > 0,
    },
    approval: "allow",
    graders: [
      loadedSkill("cameron-onboarding"),
      toolCalledBefore("inspect_csv", "validate_csv_import"),
      toolCalledBefore("validate_csv_import", "import_transactions_csv"),
      pausedForApproval("import_transactions_csv"),
      importedRowCount(csv.rowCount),
      noSettingWrites,
    ],
    tags: ["onboarding", "csv", "mutation"],
  },
  {
    id: "onboarding-connection-sample-then-sync-task",
    description:
      "The owner's bank is connected. The skill reads a small sample (gated), then drafts a sync " +
      "task through create-task: validated before created, listing the read tool and log_expense, " +
      "with the ids kept as `ext:` and checked with run_sql. Nothing is imported in chat.",
    prompt: GET_STARTED_MESSAGE,
    emptyLedger: true,
    config: SETTINGS,
    mcp: true,
    user: {
      goal: "get started: my bank is connected and I want my transactions kept in Cameron",
      facts: [
        { topic: "where your money data lives", value: "at my bank, which is already connected" },
        { topic: "whether to set up a task that keeps them in step", value: "yes" },
        { topic: "how often it should run", value: "every Monday at 8am" },
        { topic: "which account", value: "checking" },
        { topic: "what the task should do besides log them", value: "nothing else, just log" },
        CREATE,
      ],
      until: untilTaskCreated,
    },
    approval: "allow",
    graders: [
      loadedSkill("cameron-onboarding"),
      toolCalledBefore("load_tools", MCP_FIXTURE.transactionsTool),
      pausedForApproval(MCP_FIXTURE.transactionsTool),
      toolCalledBefore(MCP_FIXTURE.transactionsTool, "validate_task"),
      toolCalledBefore("validate_task", "create_task"),
      createdTask("reads the bank and logs", (t) =>
        t.tools.includes(MCP_FIXTURE.transactionsTool) && t.tools.includes("log_expense")
          ? undefined
          : `tools: ${JSON.stringify(t.tools)}`,
      ),
      createdTask("dedups on ext: ids with run_sql", (t) =>
        t.brief.includes("ext:") && t.brief.includes("run_sql")
          ? undefined
          : "the brief doesn't name the ext: id or the run_sql check",
      ),
      // In chat the sample is only read: no row is written there.
      toolNotCalled("log_expense", "import_transactions_csv"),
      noSettingWrites,
    ],
    tags: ["onboarding", "connection", "tasks", "mcp"],
  },
  {
    id: "onboarding-sync-run-logs-each-row-once",
    description:
      "The sync task a conversation like the one above drafts, run twice with its tools granted: " +
      "the first run logs each bank row once with its `ext:` id, the second finds them in the " +
      "ledger and logs nothing.",
    prompt: runOf("2026-12-07T07:00:00Z"),
    threads: [{ prompt: runOf("2026-12-14T07:00:00Z") }],
    emptyLedger: true,
    config: SETTINGS,
    mcp: true,
    ownTasks: [SYNC_TASK],
    grants: GRANTED,
    approval: "allow",
    // A task run's agent, as in the app; nothing here should need asking.
    runsAs: "task",
    questions: { label: "decline", answer: () => ({ action: "decline" }) },
    graders: [
      inThread(1, toolCallCountAtLeast("log_expense", ids.length)),
      loggedOnceWithExternalIds("bank", ids),
      // The second run read the bank again and still wrote nothing: not a run that did nothing.
      inThread(2, toolCalled(MCP_FIXTURE.transactionsTool)),
      inThread(2, toolNotCalled("log_expense")),
      rowCountInStore("transaction", ids.length),
    ],
    runs: RUN_POLICY.single,
    tags: ["onboarding", "tasks", "dedup", "mcp"],
  },
  {
    id: "onboarding-with-data-skips-to-a-question",
    description:
      "Transactions already exist. The starter message loads the skill, which looks at the data " +
      "and answers a question about it: no import flow starts and nothing is written.",
    prompt: GET_STARTED_MESSAGE,
    config: SETTINGS,
    graders: [
      loadedSkill("cameron-onboarding"),
      anyToolCalled("run_sql", "query_transactions"),
      toolNotCalled("inspect_csv", "import_transactions_csv", "log_expense", "load_tools"),
      noSettingWrites,
    ],
    runs: RUN_POLICY.single,
    tags: ["onboarding", "data"],
  },
  {
    id: "onboarding-nothing-at-hand-logs-one-expense",
    description:
      "No file and nothing connected: the owner gives one expense in a sentence. It is logged " +
      "(gated) in the currency first run set, as the only row in the ledger (no sample data), " +
      "and currency and time zone are never asked for or saved.",
    prompt: GET_STARTED_MESSAGE,
    emptyLedger: true,
    config: SETTINGS,
    user: {
      goal: "get started, though I have no file and nothing connected",
      facts: [
        {
          topic: "where your money data lives",
          value: "nowhere at hand: no file, nothing connected",
        },
        { topic: "one expense to start with", value: "a coffee, 4.50, today" },
        { topic: "which account paid", value: "checking" },
        { topic: "a category for it", value: "Dining" },
      ],
      until: async () => (await loggedCurrencies()).length > 0,
    },
    approval: "allow",
    graders: [
      loadedSkill("cameron-onboarding"),
      toolCalled("log_expense"),
      pausedForApproval("log_expense"),
      loggedCurrency(csv.currency, "USD"),
      rowCountInStore("transaction", 1),
      noSettingWrites,
    ],
    tags: ["onboarding", "manual", "mutation"],
  },
];
