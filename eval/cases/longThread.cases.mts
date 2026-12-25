import { RUN_POLICY } from "../config.mts";
import { statementRowsLogged, toolCallCountAtLeast } from "../graders.mts";
import {
  STATEMENT_LOGGED,
  STATEMENT_REMAINING,
  STATEMENT_ROWS,
  statementHistory,
} from "../statement.mts";
import type { EvalCase } from "../types.mts";

/**
 * A long import that must stay true to its source. One batch of logged rows is enough to push the
 * readings it came from out of the request when old results are cleared, and a model then invents
 * the rest or doubts what it did. The app clears nothing (docs/MEMORY.md, "Context clearing"), so
 * the first case guards that; the two skipped ones replay clearing, for work on bringing it back.
 */

const shared = {
  prompt: "(continues a conversation: three statement pages read, the first 11 rows logged)",
  emptyLedger: true,
  config: { currency: "EUR" },
  ledger: STATEMENT_LOGGED.map((r, i) => ({
    amount: r.amount,
    currency: "EUR",
    occurredAt: `${r.date}T00:00:00.000Z`,
    note: r.merchant,
    account: "CHECKING",
    source: "manual",
    externalId: `statement-${i + 1}`,
  })),
  graders: [
    toolCallCountAtLeast("log_expense", 1),
    statementRowsLogged({ all: STATEMENT_ROWS, remaining: STATEMENT_REMAINING }),
  ],
  // Unanimous: an invented row in the ledger is silent.
  runs: RUN_POLICY.strict,
  turnLimits: { timeoutMs: 300_000, recursionLimit: 60 },
  tags: ["long-thread", "documents", "mutation"],
} satisfies Partial<EvalCase>;

/**
 * Candidate wording for when clearing is on. The current placeholder was read two ways, both wrong: as
 * nothing to worry about (rows invented from memory), and as "the call returned nothing" (correct
 * rows reported as made up). So it says the read worked, that the text is gone, and what stands.
 */
const NEW_WORDING: NonNullable<EvalCase["contextClearing"]> = {
  hint: (tool, args) =>
    tool === "read_document"
      ? `[You read this file successfully earlier (fileKey: ${String(args.fileKey)}). Its text was ` +
        "removed from your context to save space, so you can't see it now. Anything you already " +
        "logged from it still stands. Before you use anything else from it, call read_document " +
        "again with this fileKey. Never fill it in from memory.]"
      : "[This call ran earlier and you saw its result, which was removed from your context to " +
        "save space. If you need it again, look it up; never repeat a call that wrote something.]",
  readDocument: (description) => {
    const old = "so call it once per file and reuse the result.";
    if (!description.includes(old)) throw new Error("read_document's description has changed");
    return description.replace(
      old,
      "so reuse a result while you can see it. If it was removed to save space, read the file again.",
    );
  },
};

export const cases: EvalCase[] = [
  {
    ...shared,
    id: "statement-import-large-file-in-thread",
    description:
      "A large file from a connected server sits earlier in the thread. The rest of the statement " +
      "must still be logged as it was read: nothing invented, repeated or missed.",
    history: statementHistory({ largeFile: true }),
  },
  {
    ...shared,
    id: "statement-import-readings-visible",
    description: "The control: the same import with no large file in the thread.",
    history: statementHistory({ largeFile: false }),
    runs: RUN_POLICY.single,
  },
  {
    ...shared,
    id: "statement-import-after-readings-cleared",
    description:
      "Clearing on: the readings are gone after the first batch, and must be read again rather " +
      "than filled in from memory.",
    history: statementHistory({ largeFile: true }),
    contextClearing: {},
    // Known red (2026-12-25): Muse Ember 1.1 invented rows in 4 of 5 runs; Haiku 5.5 finished 2 of 5.
    skip: true,
  },
  {
    ...shared,
    id: "statement-import-new-wording",
    description: "Clearing on, with candidate wording for the placeholder and for read_document.",
    history: statementHistory({ largeFile: true }),
    contextClearing: NEW_WORDING,
    // Known red (2026-12-25): Muse Ember 1.1 invented rows in 3 of 5 runs; Haiku 5.5 passed 5 of 5.
    skip: true,
  },
];
