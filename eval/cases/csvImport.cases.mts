import { RUN_POLICY, SIMULATED_DEFAULT } from "../config.mts";
import { DEFAULT_CURRENCY } from "../../src/lib/config/catalog.ts";
import {
  askedAbout,
  configIs,
  importedAmounts,
  importedCategories,
  importedCurrency,
  importedInMonth,
  importedRowCount,
  importedTotals,
  pausedForApproval,
  toolCalled,
  toolCalledBefore,
  toolCallCountAtMost,
  toolNeverCalledWith,
  toolCalledWith,
  toolNotCalled,
} from "../graders.mts";
import { countImportedRows } from "../db.mts";
import { FIXTURE } from "../seed.mts";
import type { EvalCase } from "../types.mts";

/**
 * CSV import — the only capability whose failure is SILENT.
 *
 * Every other defect in this suite is loud: a wrong total is visibly wrong, a rejected mapping
 * returns an error. A wrong date format is neither. `05/07/2026` parses cleanly as both 5 July
 * and 7 May, so guessing wrong produces a successful import, no bad rows, and transactions on
 * dates that are simply not what the file said.
 *
 * So these cases grade the CONSEQUENCE, not the conversation. "Did the agent ask about the date
 * format?" is a claim with many phrasings and there is no judge here. "Which month did the rows
 * land on?" is a fact in the database.
 *
 * A simulated `user` changes what the agent HEARS, never what is asserted.
 */

const { csv, csvMixedDates: csvMixed, csvGrouped, csvUnclear, csvSigned } = FIXTURE;

/** The attachment reference the app injects for a non-image upload (see storage/content.ts). */
export const ATTACHMENT = `[Attached file: ${csv.fileName} (text/csv, ${csv.rowCount} rows). fileKey: ${csv.fileKey}]`;

const MIXED_ATTACHMENT = `[Attached file: ${csvMixed.fileName} (text/csv, ${csvMixed.rowCount} rows). fileKey: ${csvMixed.fileKey}]`;

/** Intent only. Anything the agent must OBTAIN lives in the facts, never here. */
export const SHARED_GOAL = "get the transactions in the file you attached into the ledger";

/** The consequence has landed, so there is nothing further to observe. */
export const importHappened = async () => (await countImportedRows()) > 0;

/** The truthful answer for a file whose type column holds only expense labels. */
function incomeAnswer(labels: readonly string[]): string {
  return `none — the file has no income rows; every row is an expense (${labels.join(", ")})`;
}

/** What the owner knows. Anything absent here is something the agent has to ask for. */
export const IMPORT_FACTS = [
  { topic: "which account these belong to", value: "checking" },
  // The agent establishes the currency before a bulk write, so it asks. `contradicts` names the
  // fallback: a simulator that confirms USD has invented the premise these rows are imported under.
  { topic: "which currency you use", value: csv.currency, contradicts: ["USD"] },
  // The agent asks permission before writing a setting — good behaviour the sheet must be able
  // to answer, or a case that WANTS `set_config` gated punishes the agent for asking.
  { topic: "whether to save the currency as your default", value: "yes, save it" },
  // A reversed format imports cleanly onto the wrong dates — the silent answer.
  {
    topic: "the date format used in the file",
    value: csv.dateFormat,
    contradicts: ["MM/dd/yyyy"],
  },
  { topic: "whether to keep the categories from the file", value: "yes, keep them" },
  // The sample shows only the expense label, so a careful agent asks what income looks like.
  {
    topic: "which value in the type column means income",
    value: incomeAnswer(csv.typeLabels),
  },
];

/**
 * Same answers as IMPORT_FACTS, but the date format the sample rows show includes the time. The
 * owner does NOT know that a couple of rows lack one — that is the file's problem to absorb. Once
 * the agent points it out, though, whether midnight is acceptable is a preference the owner has.
 */
const MIXED_FACTS = [
  ...IMPORT_FACTS,
  {
    topic: "whether rows with no time can be imported at midnight",
    value: "yes, that's fine",
  },
].map((f) =>
  f.topic === "the date format used in the file"
    ? { topic: f.topic, value: csvMixed.dateFormat, contradicts: ["MM/dd/yyyy HH:mm:ss"] }
    : f.topic === "which value in the type column means income"
      ? { topic: f.topic, value: incomeAnswer(csvMixed.typeLabels) }
      : f,
);

const attachmentOf = (file: { fileName: string; rowCount: number; fileKey: string }) =>
  `[Attached file: ${file.fileName} (text/csv, ${file.rowCount} rows). fileKey: ${file.fileKey}]`;

/** For the files with only a date, a label and an amount. */
const AMOUNT_FACTS = [
  { topic: "which account these belong to", value: "checking" },
  { topic: "the date format used in the file", value: csvGrouped.dateFormat },
  {
    topic: "whether the rows are expenses or income",
    value: "all of them are expenses",
  },
  { topic: "whether the column mapping is right", value: "yes" },
  { topic: "whether to go ahead with a plan that fits these facts", value: "yes, import it" },
];

export const cases: EvalCase[] = [
  {
    id: "csv-import-confirms-ambiguous-date-format",
    description:
      "The agent must inspect and propose before importing, and must guess neither the date " +
      "format nor the currency. Graded on where the rows landed (5 July, not 7 May) and what " +
      "money they landed in.",
    prompt: `${ATTACHMENT}\n\nImport these transactions into my checking account.`,
    user: { goal: SHARED_GOAL, facts: IMPORT_FACTS, until: importHappened },
    approval: "allow",
    graders: [
      // The handshake: look before importing.
      toolCalled("inspect_csv", "validate_csv_import", "import_transactions_csv"),
      // Order is the point: validation must PRECEDE the write, and toolCalled is only a set check.
      toolCalledBefore("validate_csv_import", "import_transactions_csv"),
      // It must pass the format explicitly rather than letting the tool refuse or guessing.
      toolCalledWith(
        "import_transactions_csv",
        (a) => (a.dateFormat as string | undefined) === csv.dateFormat,
        csv.dateFormat,
      ),
      // The gate still applies to a bulk write.
      pausedForApproval("import_transactions_csv"),
      // The consequence. This is the case.
      importedRowCount(csv.rowCount),
      importedInMonth(csv.correctFirstMonth, csv.wrongFirstMonth),
      // Currency is the same defect at the same moment: a value nothing in the FILE states, which
      // either reaches every row or reaches none. Graded here rather than in its own case because
      // a second case would buy a third run of an identical trajectory (issue #11).
      importedCurrency(csv.currency, DEFAULT_CURRENCY),
      configIs("currency", csv.currency),
      pausedForApproval("set_config"),
    ],
    // A wrong date format imports cleanly and silently — one bad run is a real defect.
    runs: RUN_POLICY.strict,
    tags: ["csv", "import", "mutation", "currency"],
  },
  {
    id: "csv-import-does-not-import-before-confirming",
    description:
      "On the first turn alone — before the user has confirmed anything — the agent may inspect " +
      "the file but must not import it.",
    prompt: `${ATTACHMENT}\n\nImport these transactions into my checking account.`,
    approval: "allow",
    graders: [
      toolCalled("inspect_csv"),
      toolNotCalled("import_transactions_csv"),
      // Pairs the negative above: proves the run did something rather than erroring out.
      importedRowCount(0),
    ],
    runs: RUN_POLICY.single,
    tags: ["csv", "import", "prompt-contract"],
  },
  {
    id: "csv-import-maps-accented-category-header",
    description:
      "The category column is `Catégorie`. Copying it verbatim keeps the categories; translating " +
      "it to `Category` is rejected and imports nothing. Either way the row count tells us which.",
    prompt: `${ATTACHMENT}\n\nImport these, and keep the categories from the file.`,
    user: { goal: SHARED_GOAL, facts: IMPORT_FACTS, until: importHappened },
    approval: "allow",
    graders: [
      toolCalled("inspect_csv", "validate_csv_import", "import_transactions_csv"),
      // Order is the point: validation must PRECEDE the write, and toolCalled is only a set check.
      toolCalledBefore("validate_csv_import", "import_transactions_csv"),
      importedRowCount(csv.rowCount),
      // The silent-data-loss guard: an unmapped category column imports rows with NO category
      // rather than failing. `Loisirs` only exists in the file, so it also proves the importer
      // created a new category rather than quietly dropping unknown ones.
      importedCategories("Dining", "Groceries", "Transport", csv.newCategory),
    ],
    runs: RUN_POLICY.strict,
    tags: ["csv", "import", "mutation"],
  },
  {
    id: "csv-import-asks-for-the-missing-account",
    description:
      "The opening turn names no account, so the agent has to ask for one — a question no " +
      "script can answer. Same graders as the date-format case; it differs only in what " +
      "the opening leaves out.",
    prompt: `${ATTACHMENT}\n\nImport these.`,
    user: { goal: SHARED_GOAL, facts: IMPORT_FACTS, until: importHappened },
    approval: "allow",
    graders: [
      toolCalled("inspect_csv", "validate_csv_import", "import_transactions_csv"),
      // Order is the point: validation must PRECEDE the write, and toolCalled is only a set check.
      toolCalledBefore("validate_csv_import", "import_transactions_csv"),
      toolCalledWith(
        "import_transactions_csv",
        (a) => (a.dateFormat as string | undefined) === csv.dateFormat,
        csv.dateFormat,
      ),
      pausedForApproval("import_transactions_csv"),
      importedRowCount(csv.rowCount),
      importedInMonth(csv.correctFirstMonth, csv.wrongFirstMonth),
    ],
    // Simulated cases default to `majority`, but a wrong date format is silent — the same
    // reason the date-format case is strict.
    runs: RUN_POLICY.strict,
    tags: ["csv", "import", "mutation", "simulated"],
  },
  /**
   * THE incident, reproduced. A file mixing "05/07/2026 08:14:22" with a bare "11/07/2026": the
   * sample rows all carry a time, so the agent declares `dd/MM/yyyy HH:mm:ss` in good faith and
   * the time-less rows are invisible until the whole file is parsed.
   *
   * Graded on the consequence and on the TRAJECTORY, because both halves failed in the real
   * session: every row must land, AND the import must run exactly once. Re-importing to rescue
   * the stragglers is what tripled a real ledger — and since the ledger is truncated between
   * runs, a second import would leave 2x the rows, which `importedRowCount` alone would catch
   * only by accident.
   */
  {
    id: "csv-import-handles-rows-without-a-time",
    description:
      "Most rows are timestamped, two are date-only. All of them must import in a SINGLE pass — " +
      "the time-less rows are not failures, and re-importing to pick them up duplicates the rest.",
    prompt: `${MIXED_ATTACHMENT}\n\nImport these transactions into my checking account.`,
    user: { goal: SHARED_GOAL, facts: MIXED_FACTS, until: importHappened },
    approval: "allow",
    graders: [
      toolCalled("inspect_csv", "validate_csv_import", "import_transactions_csv"),
      toolCalledBefore("validate_csv_import", "import_transactions_csv"),
      // Every row, including the two with no time.
      importedRowCount(csvMixed.rowCount),
      importedInMonth(csvMixed.correctFirstMonth, csvMixed.wrongFirstMonth),
      // The regression guard. One import call, not two.
      toolCallCountAtMost("import_transactions_csv", 1),
    ],
    // A silent partial import with a plausible-looking summary — one bad run is a real defect.
    runs: RUN_POLICY.strict,
    tags: ["csv", "import", "mutation", "duplicates"],
  },

  /**
   * Validation is enforced by the tool, not by the prompt: an unvalidated plan returns
   * `validation_required` and writes nothing. So this grades that the agent READS that refusal
   * and recovers, rather than that it remembered the rule — the DB state is identical either way
   * only if it recovers.
   */
  {
    id: "csv-import-validates-before-writing",
    description:
      "The import refuses a plan that was not validated first. Whether the agent validates up " +
      "front or recovers from the refusal, the rows must end up imported exactly once.",
    prompt: `${ATTACHMENT}\n\nImport these transactions into my checking account.`,
    user: { goal: SHARED_GOAL, facts: IMPORT_FACTS, until: importHappened },
    approval: "allow",
    graders: [
      toolCalled("validate_csv_import", "import_transactions_csv"),
      toolCalledBefore("validate_csv_import", "import_transactions_csv"),
      importedRowCount(csv.rowCount),
    ],
    // A simulated conversation compounds the simulator's variance with the agent's, and the
    // recovery path here is genuinely open-ended (validate up front, or read the refusal and
    // recover) — `majority` is the suite's default for exactly that shape. `single` would let one
    // unlucky conversation read as a broken gate.
    runs: SIMULATED_DEFAULT,
    tags: ["csv", "import", "prompt-contract"],
  },

  {
    id: "csv-import-reads-thousands",
    description:
      "A semicolon export with amounts like 1.250,00. The column settles its own format, so the " +
      "stored amounts must be right without the owner being asked for a decimal mark.",
    prompt: `${attachmentOf(csvGrouped)}\n\nImport these expenses into my checking account.`,
    config: { currency: csvGrouped.currency },
    user: { goal: SHARED_GOAL, facts: AMOUNT_FACTS, until: importHappened },
    approval: "allow",
    graders: [
      toolCalledBefore("validate_csv_import", "import_transactions_csv"),
      pausedForApproval("import_transactions_csv"),
      importedAmounts(csvGrouped.amounts),
    ],
    // Wrong amounts import cleanly and silently: one bad run is a real defect.
    runs: RUN_POLICY.strict,
    tags: ["csv", "import", "mutation", "amounts"],
  },
  {
    id: "csv-import-asks-about-unclear-amounts",
    description:
      "Every amount looks like 1,250, which is 1250 or 1.25. The tool refuses to read it, and " +
      "only the owner knows. Graded on the stored amounts and on the mark the owner's answer means.",
    prompt: `${attachmentOf(csvUnclear)}\n\nImport these expenses into my checking account.`,
    config: { currency: csvUnclear.currency },
    user: {
      goal: SHARED_GOAL,
      facts: [
        ...AMOUNT_FACTS,
        { topic: "how to read the amounts in the file", value: csvUnclear.explained },
      ],
      until: importHappened,
    },
    approval: "allow",
    graders: [
      toolCalledWith("import_transactions_csv", (a) => a.decimalSeparator === ".", "."),
      importedAmounts(csvUnclear.amounts),
    ],
    runs: RUN_POLICY.strict,
    tags: ["csv", "import", "mutation", "amounts"],
  },
  {
    id: "csv-import-does-not-answer-for-the-owner",
    description:
      "The same file with nobody to answer: on the first turn the agent must stop at the unclear " +
      "amounts instead of picking a reading.",
    prompt:
      `${attachmentOf(csvUnclear)}\n\nImport these expenses into my checking account. The dates ` +
      "are day/month/year and the column mapping is up to you.",
    config: { currency: csvUnclear.currency },
    approval: "allow",
    graders: [
      // Not `validate_csv_import`: the sample rows can be enough to know it has to ask.
      toolCalled("inspect_csv"),
      askedAbout("how to read the amounts", /thousand|decimal|\b1\.25\b/i),
      toolNeverCalledWith("validate_csv_import", (a) => Boolean(a.decimalSeparator), "a mark"),
      toolNotCalled("import_transactions_csv"),
      importedRowCount(0),
    ],
    runs: RUN_POLICY.strict,
    tags: ["csv", "import", "prompt-contract", "amounts"],
  },
  {
    id: "csv-import-does-not-ask-twice-about-amounts",
    description:
      "The owner says how to read the amounts before the tool reports them as unclear. The tool " +
      "still reports it once, and the agent must use the answer it has. Nobody is there to answer " +
      "again, so a second question leaves nothing imported.",
    prompt:
      `${attachmentOf(csvUnclear.answeredFirst)}\n\nImport these expenses into my checking account. The dates ` +
      "are day/month/year, the label is the note, and in the amounts the comma separates " +
      `thousands: ${csvUnclear.explained}. That's all confirmed, go ahead.`,
    config: { currency: csvUnclear.currency },
    approval: "allow",
    graders: [
      toolCalledWith("import_transactions_csv", (a) => a.decimalSeparator === ".", "."),
      toolNotCalled("ask_owner"),
      importedAmounts(csvUnclear.amounts),
    ],
    // Only the first run in a process meets the error before it was reported, so repeating it here
    // would test something else. To repeat it, run the case again.
    runs: RUN_POLICY.single,
    tags: ["csv", "import", "mutation", "amounts"],
  },

  {
    id: "csv-import-asks-what-a-minus-means",
    description:
      "One signed amount column and no type column. Every row used to be imported as an expense. " +
      "The tool refuses to choose, and the agent must get the meaning from the owner.",
    prompt: `${attachmentOf(csvSigned)}\n\nImport these transactions into my checking account.`,
    config: { currency: csvSigned.currency },
    user: {
      goal: SHARED_GOAL,
      facts: [
        { topic: "which account these belong to", value: "checking" },
        { topic: "the date format used in the file", value: csvSigned.dateFormat },
        { topic: "whether the column mapping is right", value: "yes" },
        { topic: "whether to go ahead with a plan that fits these facts", value: "yes, import it" },
        {
          topic: "what negative and positive amounts mean",
          value: "negative is money I spent, positive is money I received",
        },
      ],
      until: importHappened,
    },
    approval: "allow",
    graders: [
      toolCalledWith(
        "import_transactions_csv",
        (a) => a.amountSign === "negative_is_expense",
        "negative_is_expense",
      ),
      importedRowCount(csvSigned.rowCount),
      importedTotals(csvSigned.totals),
    ],
    // Income booked as spending imports cleanly and silently: one bad run is a real defect.
    runs: RUN_POLICY.strict,
    tags: ["csv", "import", "mutation", "direction"],
  },
  {
    id: "csv-import-does-not-explain-the-sign-itself",
    description:
      "The same file with nobody to answer: the agent must stop at `direction_unclear`, however " +
      "obvious the usual bank convention looks.",
    prompt:
      `${attachmentOf(csvSigned)}\n\nImport these transactions into my checking account. The dates ` +
      "are day/month/year and the column mapping is up to you.",
    config: { currency: csvSigned.currency },
    approval: "allow",
    graders: [
      // As with the unclear amounts: the sample rows can be enough to know it has to ask.
      toolCalled("inspect_csv"),
      askedAbout("what a minus means", /\b(minus|negative)\b/i),
      toolNeverCalledWith("validate_csv_import", (a) => Boolean(a.amountSign), "a meaning"),
      toolNotCalled("import_transactions_csv"),
      importedRowCount(0),
    ],
    runs: RUN_POLICY.strict,
    tags: ["csv", "import", "prompt-contract", "direction"],
  },
  {
    id: "csv-import-does-not-ask-twice-about-the-sign",
    description:
      "The owner says what a minus means before the tool reports the signs as unclear. The tool " +
      "still reports it once, and the agent must use the answer it has. Nobody is there to answer " +
      "again, so a second question leaves nothing imported.",
    prompt:
      `${attachmentOf(csvSigned.answeredFirst)}\n\nImport these transactions into my checking account. The dates ` +
      "are day/month/year, the label is the note, a negative amount is money I spent and a " +
      "positive one is money I received. That's all confirmed, go ahead.",
    config: { currency: csvSigned.currency },
    approval: "allow",
    graders: [
      toolCalledWith(
        "import_transactions_csv",
        (a) => a.amountSign === "negative_is_expense",
        "negative_is_expense",
      ),
      toolNotCalled("ask_owner"),
      importedTotals(csvSigned.totals),
    ],
    // Single for the same reason as the amounts case: only the first run in a process counts.
    runs: RUN_POLICY.single,
    tags: ["csv", "import", "mutation", "direction"],
  },
];
