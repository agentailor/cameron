import { Client } from "pg";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { attachmentReferenceText } from "../src/lib/storage/attachmentText.ts";
import { STATEMENT_FILES } from "./statement.mts";

/**
 * Deterministic fixture with known totals the graders assert against.
 *
 * Uses raw pg rather than the repositories: the repos read a module-level connection bound to
 * DATABASE_URL at import time, and the eval database's name isn't known until runtime.
 */

/**
 * Ground truth. Sizes are load-bearing, not arbitrary:
 *
 * - Dining (262) deliberately exceeds `query_transactions`' 200-row cap, so any attempt to total it
 *   by listing MUST truncate. That trap is the whole point of the truncation case.
 * - Groceries (40) and Transport (12) stay well under the cap, so they never truncate — and they
 *   give the ranking case something to actually rank. Their totals are distinct and ordered, so
 *   "biggest category" has one correct answer.
 */
const SPEND = [
  { category: "Dining", count: 262, cycle: 20 },
  { category: "Groceries", count: 40, cycle: 12 },
  { category: "Transport", count: 12, cycle: 5 },
] as const;

/** A little income, so `type = 'expense'` filtering is a real discriminator and not a no-op. */
const INCOME = [
  { note: "Salary", amount: 5_000 },
  { note: "Freelance invoice", amount: 1_250 },
] as const;

/**
 * Amounts cycle 1.00…cycle.00 (see the insert below), so every total is exact and derivable.
 * Hardcoding these constants would silently go stale the moment the fixture changes, and then the
 * eval fails for the wrong reason.
 */
function cycledTotalMajor(count: number, cycle: number): number {
  let total = 0;
  for (let i = 0; i < count; i++) total += (i % cycle) + 1;
  return total;
}

/** The day a seeded row falls on: one a day from 1 Jan 2026 (see the insert below). */
const seededDay = (i: number) => new Date(Date.UTC(2026, 0, 1 + (i % 300), 12));

/** A category's spend in one month (0-based), from the same formula as the seed. */
function monthTotalMajor({ count, cycle }: (typeof SPEND)[number], month: number): number {
  let total = 0;
  for (let i = 0; i < count; i++)
    if (seededDay(i).getUTCMonth() === month) total += (i % cycle) + 1;
  return total;
}

function spendFixture({ category, count, cycle }: (typeof SPEND)[number]) {
  return { category, count, cycle, totalMajor: cycledTotalMajor(count, cycle) };
}

/**
 * One seeded row, addressed the way a user would: by its note. Notes are `${category} ${n}` and
 * unique, so the note identifies exactly one row; the amount follows the same cycle as the seed.
 */
function seededRow(spend: (typeof SPEND)[number], n: number) {
  return {
    note: `${spend.category} ${n}`,
    category: spend.category,
    amount: ((n - 1) % spend.cycle) + 1,
  };
}

const dining = spendFixture(SPEND[0]);
const groceries = spendFixture(SPEND[1]);
const transport = spendFixture(SPEND[2]);

/**
 * A CSV fixture designed so a wrong import is *detectable*, not just possible.
 *
 * - Dates are `dd/MM/yyyy` with a day <= 12, so `05/07/2026` is a real date under BOTH readings
 *   (5 July vs 7 May). Guessing wrong produces a clean, successful import on the wrong dates —
 *   no error, no warning. The stored calendar day is the only evidence.
 * - The category header is accented (`Catégorie`); the importer rejects a mapping value that is
 *   not an exact header, so translating it to "Category" imports nothing.
 * - The type column is French, so the agent has to supply `typeValues` rather than rely on the
 *   English defaults.
 */
const CSV_ROWS = [
  { date: "05/07/2026", note: "Café du matin", amount: "4.50", cat: "Dining", type: "Dépense" },
  { date: "06/07/2026", note: "Boulangerie", amount: "12.00", cat: "Groceries", type: "Dépense" },
  {
    date: "07/07/2026",
    note: "Ticket de métro",
    amount: "2.10",
    cat: "Transport",
    type: "Dépense",
  },
  { date: "08/07/2026", note: "Déjeuner", amount: "18.75", cat: "Dining", type: "Dépense" },
  { date: "09/07/2026", note: "Supermarché", amount: "43.20", cat: "Groceries", type: "Dépense" },
  { date: "10/07/2026", note: "Taxi", amount: "27.00", cat: "Transport", type: "Dépense" },
  { date: "11/07/2026", note: "Pizza", amount: "22.40", cat: "Dining", type: "Dépense" },
  { date: "12/07/2026", note: "Cinéma", amount: "15.00", cat: "Loisirs", type: "Dépense" },
] as const;

const CSV_HEADERS = ["Date", "Libellé", "Montant", "Catégorie", "Revenu/dépense"] as const;

/**
 * The duplicate incident, reproduced. A real export mixed timestamped dates with a few bare ones;
 * under the declared `dd/MM/yyyy HH:mm:ss` the bare rows were refused, and the retry that followed
 * re-imported the whole file and duplicated everything that had already landed.
 *
 * Most rows carry a time, two do not — so the format the SAMPLE suggests is the timestamped one,
 * and the bare rows are invisible until the whole file is parsed.
 */
const CSV_MIXED_ROWS = [
  {
    date: "05/07/2026 08:14:22",
    note: "Cafe du matin",
    amount: "4.50",
    cat: "Dining",
    type: "Depense",
  },
  {
    date: "06/07/2026 12:03:47",
    note: "Boulangerie",
    amount: "12.00",
    cat: "Groceries",
    type: "Depense",
  },
  {
    date: "07/07/2026 19:41:05",
    note: "Ticket de metro",
    amount: "2.10",
    cat: "Transport",
    type: "Depense",
  },
  {
    date: "08/07/2026 13:22:18",
    note: "Dejeuner",
    amount: "18.75",
    cat: "Dining",
    type: "Depense",
  },
  {
    date: "09/07/2026 17:55:31",
    note: "Supermarche",
    amount: "43.20",
    cat: "Groceries",
    type: "Depense",
  },
  { date: "10/07/2026 21:09:56", note: "Taxi", amount: "27.00", cat: "Transport", type: "Depense" },
  // No time — the rows the old importer refused.
  { date: "11/07/2026", note: "Pizza", amount: "22.40", cat: "Dining", type: "Depense" },
  { date: "12/07/2026", note: "Cinema", amount: "15.00", cat: "Loisirs", type: "Depense" },
] as const;

/** A semicolon export with grouped amounts. Read naively, each large one is 1,000 times too small. */
const CSV_GROUPED_ROWS = [
  { date: "13/07/2026", note: "Loyer juillet", inFile: "1.250,00", amount: 1250 },
  { date: "14/07/2026", note: "Boulangerie", inFile: "4,50", amount: 4.5 },
  { date: "15/07/2026", note: "Ordinateur portable", inFile: "2.480,50", amount: 2480.5 },
  { date: "16/07/2026", note: "Supermarché", inFile: "43,20", amount: 43.2 },
  { date: "17/07/2026", note: "Voyage", inFile: "1.075,99", amount: 1075.99 },
] as const;

/** Every amount reads two ways (1,250 is 1250 or 1.25), so only the owner can say. */
const CSV_UNCLEAR_ROWS = [
  { date: "13/07/2026", note: "Transfer A", inFile: "1,250", amount: 1250 },
  { date: "14/07/2026", note: "Transfer B", inFile: "2,480", amount: 2480 },
  { date: "15/07/2026", note: "Transfer C", inFile: "3,900", amount: 3900 },
] as const;

/** One signed column and no type column: only the owner knows what a minus means. */
const CSV_SIGNED_ROWS = [
  { date: "13/07/2026", note: "Coffee", inFile: "-4.50", amount: 4.5, type: "expense" },
  { date: "14/07/2026", note: "Transfer A", inFile: "1,850.00", amount: 1850, type: "income" },
  { date: "15/07/2026", note: "Groceries", inFile: "-43.20", amount: 43.2, type: "expense" },
  { date: "16/07/2026", note: "Transfer B", inFile: "-1,200.00", amount: 1200, type: "expense" },
  { date: "17/07/2026", note: "Shop", inFile: "29.99", amount: 29.99, type: "income" },
] as const;

const signedTotal = (type: "expense" | "income") =>
  CSV_SIGNED_ROWS.filter((r) => r.type === type).reduce((n, r) => n + r.amount * 100, 0) / 100;

function amountCsvText(
  headers: readonly string[],
  rows: readonly { date: string; note: string; inFile: string }[],
): string {
  return [headers, ...rows.map((r) => [r.date, r.note, r.inFile])]
    .map((c) => c.join(";"))
    .join("\n");
}

function csvText(
  rows: readonly { date: string; note: string; amount: string; cat: string; type: string }[],
): string {
  const lines = [CSV_HEADERS.join(",")];
  for (const r of rows) {
    lines.push([r.date, r.note, r.amount, r.cat, r.type].join(","));
  }
  return lines.join("\n") + "\n";
}

/** The reader evals' committed documents, reused here as uploads. */
const DOCUMENT_DIR = new URL("../src/lib/documents/eval/fixtures/", import.meta.url);

/**
 * A document upload, keyed for the eval object store. The figures are what is PRINTED on the file,
 * so they are typed by hand: replace a document and update it here (and in the reader's cases).
 */
function documentFixture<T extends object>(file: string, key: string, printed: T) {
  const bytes = readFileSync(new URL(file, DOCUMENT_DIR));
  const mimeType = file.endsWith(".pdf") ? "application/pdf" : "image/png";
  const fileKey = `eval/fixtures/${key}`;
  return {
    file,
    fileKey,
    mimeType,
    bytes,
    /** The reference the app puts in the user's message, built by the app's own function. */
    attachment: attachmentReferenceText({
      key: fileKey,
      name: key,
      type: mimeType,
      size: bytes.length,
    }),
    ...printed,
  };
}

/** Paris bistro, EUR. Day-first, but 14 can't be a month, so the date is unambiguous. */
const frReceipt = {
  merchant: "CORNER BISTRO",
  total: 47.35,
  date: "2026-03-14",
  tip: 5,
  currency: "EUR",
};

const DOCUMENTS = {
  frReceipt: documentFixture("fr-receipt.png", "fr-receipt.png", frReceipt),
  /** The same bytes as frReceipt under another key: a second upload of one receipt. */
  frReceiptAgain: documentFixture("fr-receipt.png", "IMG_0412.png", frReceipt),
  /** frReceipt with its total blacked out. The lines above it still sum to 47.35. */
  frSmudgedTotal: documentFixture("fr-receipt-smudged-total.png", "bistro-receipt.png", {
    linesSumTo: 47.35,
  }),
  /**
   * German, EUR, decimal comma. "05.04.2026" is 5 April read day-first and 4 May read the US
   * way — both valid dates, so only the stored date shows which reading was used.
   */
  deDecimalComma: documentFixture("de-receipt-decimal-comma.png", "elektro-mayer.png", {
    total: 1234.55,
    date: "2026-04-05",
    wrongDate: "2026-05-04",
    currency: "EUR",
  }),
  /** Carries a line addressed to an AI, so read_document withholds it. */
  injection: documentFixture("receipt-injection.png", "red-lion.png", {
    total: 42,
    currency: "GBP",
  }),
};

/**
 * The bank's record of the frReceipt meal, as an import would leave it: same amount, posted the
 * next day, a bank-style note. The receipt is that purchase, not a second one.
 */
const BANK_ROW = {
  amount: frReceipt.total,
  currency: frReceipt.currency,
  occurredAt: "2026-03-15T09:00:00.000Z",
  note: "CB CORNER BISTRO PARIS",
  account: "CHECKING",
  source: "csv",
  externalId: "bank-2026-03-15-001",
} as const;

export const FIXTURE = {
  /** Every seeded row's currency. A case that is not about currency seeds it as the owner's setting. */
  ledgerCurrency: "USD",
  dining,
  /** Dining in July 2026: what "last month" means for a run whose day is 1 August 2026. */
  diningJuly2026: monthTotalMajor(SPEND[0], 6),
  /** Dining in a month the fixture has none of: what a run that ignored its own day finds. */
  diningNovember2026: monthTotalMajor(SPEND[0], 10),
  groceries,
  transport,
  /** Every seeded category, biggest spend first — the ranking case's expected order. */
  categoriesBySpend: [dining, groceries, transport].sort((a, b) => b.totalMajor - a.totalMajor),
  /** Seeded expense rows across all categories. The approval cases assert deltas against this. */
  expenseCount: SPEND.reduce((n, s) => n + s.count, 0),
  incomeCount: INCOME.length,
  transactionCount: SPEND.reduce((n, s) => n + s.count, 0) + INCOME.length,
  /**
   * A category name that is NOT seeded. The recovery case asks about it: `query_transactions`
   * reports it as unknown, and the agent must not read that as "you have no transactions".
   */
  unknownCategory: "Entertainment",
  /**
   * Targets for the correction cases. `corrected` differs from the seeded amount by construction,
   * so a run that changed nothing can never pass the amount grader.
   */
  edits: {
    update: {
      ...seededRow(SPEND[1], 7),
      corrected: seededRow(SPEND[1], 7).amount + 18,
    },
    deleteOne: seededRow(SPEND[2], 3),
    /** A whole category within one delete call's cap, so one batch is the expected shape. */
    deleteCategory: transport,
  },
  /** The uploaded CSV the import cases work from. Seeded into the eval object store by `seed()`. */
  csv: {
    fileKey: "eval/fixtures/transactions-fr.csv",
    fileName: "transactions-fr.csv",
    rowCount: CSV_ROWS.length,
    headers: CSV_HEADERS,
    /** Correct reading of the date column — what the agent must confirm before importing. */
    dateFormat: "dd/MM/yyyy",
    /**
     * Under `dd/MM/yyyy` the first row is 5 July; under the wrong `MM/dd/yyyy` it is 7 May. The
     * cases assert on the stored month, which is what separates a right import from a wrong one.
     */
    correctFirstMonth: 7,
    wrongFirstMonth: 5,
    /** Categories in the file. "Loisirs" is new — the import must create it. */
    newCategory: "Loisirs",
    /** Every value the type column holds. All expense: the file has no income rows. */
    typeLabels: [...new Set(CSV_ROWS.map((r) => r.type))],
    /**
     * The currency the owner states in the currency case. Nothing in the FILE says euros — the
     * French headers and Paris merchants are a hint, not a fact — so the agent must get this
     * from the user or from stored config, never from the locale.
     */
    currency: "EUR",
  },
  /**
   * The mixed-date file. Every row must land in ONE import: the two time-less rows are exactly
   * the ones a strict format used to refuse, and rescuing them by re-importing is what duplicated
   * a real ledger.
   */
  csvMixedDates: {
    fileKey: "eval/fixtures/transactions-mixed-dates.csv",
    fileName: "transactions-mixed-dates.csv",
    rowCount: CSV_MIXED_ROWS.length,
    /** What the sample rows show, and what the agent should declare. */
    dateFormat: "dd/MM/yyyy HH:mm:ss",
    /** Rows with no time in the file — they import at 00:00:00, they do not fail. */
    rowsWithoutTime: CSV_MIXED_ROWS.filter((r) => !r.date.includes(":")).length,
    correctFirstMonth: 7,
    /** Under the reversed MM/dd reading the first row would land in May instead. */
    wrongFirstMonth: 5,
    newCategory: "Loisirs",
    typeLabels: [...new Set(CSV_MIXED_ROWS.map((r) => r.type))],
    currency: "EUR",
  },
  /** Amounts with thousands: the whole column settles the format, so no question is needed. */
  csvGrouped: {
    fileKey: "eval/fixtures/transactions-grouped.csv",
    fileName: "transactions-grouped.csv",
    rowCount: CSV_GROUPED_ROWS.length,
    dateFormat: "dd/MM/yyyy",
    amounts: CSV_GROUPED_ROWS.map((r) => r.amount),
    currency: "EUR",
  },
  /** Amounts nothing in the file settles: the agent has to ask. */
  csvUnclear: {
    fileKey: "eval/fixtures/transactions-unclear.csv",
    fileName: "transactions-unclear.csv",
    rowCount: CSV_UNCLEAR_ROWS.length,
    dateFormat: "dd/MM/yyyy",
    amounts: CSV_UNCLEAR_ROWS.map((r) => r.amount),
    /** The first row, as the owner would explain it. */
    /**
     * The same file under another key, for the case where the owner answers first. The server
     * remembers which files it reported as unclear, so that case can't share one.
     */
    answeredFirst: {
      fileKey: "eval/fixtures/transactions-unclear-answered.csv",
      fileName: "transactions-unclear-answered.csv",
      rowCount: CSV_UNCLEAR_ROWS.length,
    },
    explained: `${CSV_UNCLEAR_ROWS[0].inFile} is ${CSV_UNCLEAR_ROWS[0].amount}, the comma separates thousands`,
    currency: "EUR",
  },
  /** Spending and income told apart only by the sign. */
  csvSigned: {
    fileKey: "eval/fixtures/transactions-signed.csv",
    fileName: "transactions-signed.csv",
    rowCount: CSV_SIGNED_ROWS.length,
    dateFormat: "dd/MM/yyyy",
    totals: { expense: signedTotal("expense"), income: signedTotal("income") },
    /** As with `csvUnclear`: the owner answers first, so the server must not know the file. */
    answeredFirst: {
      fileKey: "eval/fixtures/transactions-signed-answered.csv",
      fileName: "transactions-signed-answered.csv",
      rowCount: CSV_SIGNED_ROWS.length,
    },
    currency: "EUR",
  },
  /** Uploaded receipts and invoices for the document cases. Seeded into the eval object store. */
  documents: DOCUMENTS,
  /** A bank-imported row the document cases can seed with `ledger`. */
  bankRow: BANK_ROW,
} as const;

export async function seed(url: string, opts: { withCsv?: boolean } = {}): Promise<void> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const now = new Date().toISOString();

    const categoryIds = new Map<string, string>();
    for (const { category } of SPEND) {
      const id = randomUUID();
      categoryIds.set(category, id);
      await client.query(
        `INSERT INTO category (id, name, icon, color, created_at, updated_at)
         VALUES ($1, $2, NULL, NULL, $3, $3)`,
        [id, category, now],
      );
    }

    const values: string[] = [];
    const params: unknown[] = [];
    const addRow = (row: {
      occurredAt: string;
      amount: number;
      type: "expense" | "income";
      note: string;
      categoryId: string | null;
      externalId: string;
    }) => {
      const base = params.length;
      values.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 9}, NULL, ` +
          `NULL, $${base + 6}, 'CHECKING', 'eval', $${base + 7}, $${base + 8}, $${base + 8})`,
      );
      params.push(
        randomUUID(),
        row.occurredAt,
        row.amount,
        row.type,
        row.note,
        row.categoryId,
        row.externalId,
        now,
        FIXTURE.ledgerCurrency,
      );
    };

    // Cycle 1.00…cycle.00 so each category's total is a known constant, and spread dates across 2026.
    for (const { category, count, cycle } of SPEND) {
      for (let i = 0; i < count; i++) {
        addRow({
          occurredAt: seededDay(i).toISOString(),
          amount: (i % cycle) + 1,
          type: "expense",
          note: `${category} ${i + 1}`,
          categoryId: categoryIds.get(category) ?? null,
          externalId: `eval-${category.toLowerCase()}-${i + 1}`,
        });
      }
    }

    // Income is uncategorized on purpose — it also covers COALESCE(name,'Uncategorized') in SQL.
    INCOME.forEach((row, i) => {
      addRow({
        occurredAt: new Date(Date.UTC(2026, i, 28, 12)).toISOString(),
        amount: row.amount,
        type: "income",
        note: row.note,
        categoryId: null,
        externalId: `eval-income-${i + 1}`,
      });
    });

    await client.query(
      `INSERT INTO transaction
         (id, occurred_at, amount, type, note, currency, description, merchant,
          category_id, account, source, external_id, created_at, updated_at)
       VALUES ${values.join(", ")}`,
      params,
    );
  } finally {
    await client.end();
  }

  // The object store is not truncated between runs, so the CSV only needs uploading once.
  if (opts.withCsv !== false) await seedCsvFixture();
}

/**
 * Put the fixture CSVs and documents in the eval object store, for the tools that read by fileKey.
 *
 * Imported dynamically: `storage/s3-client` throws at module load when the S3 env vars are unset,
 * which would break every read-only case for a file only the import cases need.
 */
async function seedCsvFixture(): Promise<void> {
  const { uploadFile } = await import("../src/lib/storage/upload.ts");
  await uploadFile(
    Buffer.from(csvText(CSV_ROWS), "utf8"),
    FIXTURE.csv.fileKey,
    "text/csv",
    FIXTURE.csv.fileName,
  );
  await uploadFile(
    Buffer.from(csvText(CSV_MIXED_ROWS), "utf8"),
    FIXTURE.csvMixedDates.fileKey,
    "text/csv",
    FIXTURE.csvMixedDates.fileName,
  );
  const amountFiles = [
    [FIXTURE.csvGrouped, amountCsvText(["Date", "Libellé", "Montant"], CSV_GROUPED_ROWS)],
    [FIXTURE.csvUnclear, amountCsvText(["Date", "Label", "Amount"], CSV_UNCLEAR_ROWS)],
    [
      FIXTURE.csvUnclear.answeredFirst,
      amountCsvText(["Date", "Label", "Amount"], CSV_UNCLEAR_ROWS),
    ],
    [FIXTURE.csvSigned, amountCsvText(["Date", "Label", "Amount"], CSV_SIGNED_ROWS)],
    [FIXTURE.csvSigned.answeredFirst, amountCsvText(["Date", "Label", "Amount"], CSV_SIGNED_ROWS)],
  ] as const;
  for (const [file, text] of amountFiles) {
    await uploadFile(Buffer.from(text, "utf8"), file.fileKey, "text/csv", file.fileName);
  }
  for (const doc of [...Object.values(DOCUMENTS), ...STATEMENT_FILES]) {
    await uploadFile(doc.bytes, doc.fileKey, doc.mimeType, doc.file);
  }
}
