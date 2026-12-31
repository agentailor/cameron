import { beforeEach, describe, expect, it, vi } from "vitest";
import { callTool } from "./testing";

/**
 * Contract tests for the CSV import handshake — storage and repository stubbed.
 * Invariant: any path that would silently lose data must error and import nothing.
 */

vi.mock("@/lib/storage/content", () => ({ extractTextContent: vi.fn() }));
vi.mock("@/lib/repositories/transactionRepository", () => ({ importWithCategories: vi.fn() }));

const { extractTextContent } = await import("@/lib/storage/content");
const transactionRepo = await import("@/lib/repositories/transactionRepository");
const { inspectCsvTool, importTransactionsCsvTool, validateCsvImportTool, readCsvRowsTool } =
  await import("./csvImport");

const CSV = [
  "Date,Libellé,Montant,Catégorie",
  "05/07/2026,Café du coin,4.50,Restaurants",
  "06/07/2026,Boulangerie,3.20,Restaurants",
].join("\n");

const MAPPING = {
  amount: "Montant",
  note: "Libellé",
  date: "Date",
  category: "Catégorie",
};

beforeEach(() => {
  vi.resetAllMocks();
});

/** The import refuses an unvalidated plan, so every import test goes through validation first. */
async function validateThenImport(plan: Record<string, unknown>) {
  await callTool(validateCsvImportTool, plan);
  return callTool(importTransactionsCsvTool, plan);
}

describe("inspect_csv", () => {
  it("returns only headers, a bounded sample, and the total row count", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(CSV);

    const result = await callTool(inspectCsvTool, { fileKey: "uploads/tx.csv" });

    expect(result.headers).toEqual(["Date", "Libellé", "Montant", "Catégorie"]);
    expect(result.totalRows).toBe(2);
    // The agent must never receive the full data set.
    expect((result.sampleRows as unknown[]).length).toBeLessThanOrEqual(5);
  });

  it("returns a structured error for an unreadable fileKey instead of throwing", async () => {
    vi.mocked(extractTextContent).mockRejectedValue(new Error("NoSuchKey"));

    const result = await callTool(inspectCsvTool, { fileKey: "uploads/missing.csv" });

    expect(result.error).toBe("file_unreadable");
    // The message must tell the agent what to do — not just that it failed.
    expect(result.message).toEqual(expect.stringContaining("fileKey"));
  });

  it("reports a file with no parseable columns", async () => {
    vi.mocked(extractTextContent).mockResolvedValue("");

    const result = await callTool(inspectCsvTool, { fileKey: "uploads/empty.csv" });

    expect(result.error).toBe("no_columns_found");
  });

  // A header-only file is a VALID csv with nothing in it — a different problem from "not a csv",
  // and the user needs a different answer for each.
  it("distinguishes a header-only file from an unparseable one", async () => {
    vi.mocked(extractTextContent).mockResolvedValue("Date,Libellé,Montant");

    const result = await callTool(inspectCsvTool, { fileKey: "uploads/headers-only.csv" });

    expect(result.error).toBe("no_data_rows");
    // The headers parsed fine — report them so the agent can say what the file contained.
    expect(result.headers).toEqual(["Date", "Libellé", "Montant"]);
  });
});

describe("import_transactions_csv", () => {
  it("imports mapped rows and returns a summary only", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(CSV);
    vi.mocked(transactionRepo.importWithCategories).mockResolvedValue({
      imported: 2,
      skipped: 0,
      categorized: 2,
      categoriesCreated: ["Restaurants"],
    });

    const result = await validateThenImport({
      fileKey: "uploads/tx.csv",
      mapping: MAPPING,
      account: "CHECKING",
      dateFormat: "dd/MM/yyyy",
    });

    expect(result).toMatchObject({
      imported: 2,
      categorized: 2,
      uncategorized: 0,
      skippedBadDate: 0,
      categoriesCreated: ["Restaurants"],
    });
    // The row data itself must never come back to the model.
    expect(result.transactions).toBeUndefined();
  });

  /**
   * The v1 category bug: a mapping value that isn't a real header reads as `undefined` for every
   * row, so the field is dropped silently and the user gets a "successful" import missing data.
   */
  it("rejects a mapping that names a column not in the file, importing nothing", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(CSV);

    const result = await validateThenImport({
      fileKey: "uploads/tx.csv",
      mapping: { ...MAPPING, category: "Category" },
      account: "CHECKING",
      dateFormat: "dd/MM/yyyy",
    });

    expect(result.error).toBe("mapping_references_unknown_columns");
    expect(result.unknownColumns).toEqual([{ field: "category", column: "Category" }]);
    // The real headers come back so the agent can correct itself in one step.
    expect(result.availableHeaders).toEqual(expect.arrayContaining(["Catégorie"]));
    expect(transactionRepo.importWithCategories).not.toHaveBeenCalled();
  });

  it("refuses to guess an ambiguous date format, importing nothing", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(CSV);

    const result = await validateThenImport({
      fileKey: "uploads/tx.csv",
      mapping: MAPPING,
      account: "CHECKING",
      // dateFormat deliberately omitted: 05/07/2026 is 5 July or 7 May.
    });

    expect(result.error).toBe("date_format_required");
    expect(result.message).toEqual(expect.stringMatching(/dd\/MM\/yyyy/));
    expect(transactionRepo.importWithCategories).not.toHaveBeenCalled();
  });

  it("reports rows whose date did not match rather than importing them with today's date", async () => {
    const mixed = [
      "Date,Libellé,Montant",
      "2026-07-05,Wrong format,4.50",
      "06/07/2026,Right format,3.20",
    ].join("\n");
    vi.mocked(extractTextContent).mockResolvedValue(mixed);
    vi.mocked(transactionRepo.importWithCategories).mockResolvedValue({
      imported: 1,
      skipped: 0,
      categorized: 0,
      categoriesCreated: [],
    });

    const result = await validateThenImport({
      fileKey: "uploads/tx.csv",
      mapping: { amount: "Montant", note: "Libellé", date: "Date" },
      account: "CHECKING",
      dateFormat: "dd/MM/yyyy",
    });

    expect(result.skippedBadDate).toBe(1);
    expect(result.badDateRows).toEqual([{ row: 1, value: "2026-07-05" }]);
  });

  it("surfaces headers the mapping did not use so nothing is dropped silently", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(CSV);
    vi.mocked(transactionRepo.importWithCategories).mockResolvedValue({
      imported: 2,
      skipped: 0,
      categorized: 0,
      categoriesCreated: [],
    });

    const result = await validateThenImport({
      fileKey: "uploads/tx.csv",
      mapping: { amount: "Montant", note: "Libellé", date: "Date" },
      account: "CHECKING",
      dateFormat: "dd/MM/yyyy",
    });

    expect(result.unmappedHeaders).toEqual(["Catégorie"]);
  });
});

describe("validate_csv_import", () => {
  it("reports what would import without writing anything", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(CSV);

    const result = await callTool(validateCsvImportTool, {
      fileKey: "uploads/tx.csv",
      mapping: MAPPING,
      account: "CHECKING",
      dateFormat: "dd/MM/yyyy",
    });

    expect(result).toMatchObject({ ok: true, validated: true, wouldImport: 2, total: 2 });
    // The whole point: validation must not touch the ledger.
    expect(transactionRepo.importWithCategories).not.toHaveBeenCalled();
  });

  // A few refused rows and a mostly-refused file need OPPOSITE responses: recover row by row, or
  // fix the mapping. Conflating them is what turns a few bad rows into a duplicating re-import.
  it("steers a mostly-refused file toward fixing the mapping", async () => {
    const mostlyBad = [
      "Date,Libellé,Montant",
      ...Array.from({ length: 5 }, (_, i) => `2026-07-0${i + 1},Wrong shape,1.00`),
      "06/07/2026,Right,3.20",
    ].join("\n");
    vi.mocked(extractTextContent).mockResolvedValue(mostlyBad);

    const result = await callTool(validateCsvImportTool, {
      fileKey: "uploads/tx.csv",
      mapping: { amount: "Montant", note: "Libellé", date: "Date" },
      account: "CHECKING",
      dateFormat: "dd/MM/yyyy",
    });

    expect(result.wouldImport).toBe(1);
    expect(result.skippedBadDate).toBe(5);
    expect(result.hint).toEqual(expect.stringContaining("mapping or dateFormat is probably wrong"));
  });

  it("tells the agent to recover a few refused rows individually, not by re-importing", async () => {
    const mixed = [
      "Date,Libellé,Montant",
      "2026-07-05,Wrong shape,4.50",
      ...Array.from({ length: 4 }, (_, i) => `0${i + 1}/07/2026,Fine,1.00`),
    ].join("\n");
    vi.mocked(extractTextContent).mockResolvedValue(mixed);

    const result = await callTool(validateCsvImportTool, {
      fileKey: "uploads/tx.csv",
      mapping: { amount: "Montant", note: "Libellé", date: "Date" },
      account: "CHECKING",
      dateFormat: "dd/MM/yyyy",
    });

    expect(result.hint).toEqual(expect.stringContaining("read_csv_rows"));
    expect(result.hint).toEqual(expect.stringContaining("Do NOT re-import"));
  });

  it("returns the same counts the real import then produces", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(CSV);
    vi.mocked(transactionRepo.importWithCategories).mockResolvedValue({
      imported: 2,
      skipped: 0,
      categorized: 2,
      categoriesCreated: [],
    });
    const plan = {
      fileKey: "uploads/tx.csv",
      mapping: MAPPING,
      account: "CHECKING",
      dateFormat: "dd/MM/yyyy",
    };

    const validated = await callTool(validateCsvImportTool, plan);
    const imported = await callTool(importTransactionsCsvTool, plan);

    expect(validated.wouldImport).toBe(imported.imported);
    expect(validated.total).toBe(imported.total);
    expect(validated.skippedBadDate).toBe(imported.skippedBadDate);
  });
});

describe("import_transactions_csv — the validation gate", () => {
  // `validatedPlans` is module-level and survives between calls, so this block needs a fileKey no
  // other test has validated — otherwise the gate looks satisfied when nothing here validated it.
  const PLAN = {
    fileKey: "uploads/gate-only.csv",
    mapping: MAPPING,
    account: "CHECKING",
    dateFormat: "dd/MM/yyyy",
  };

  it("refuses a plan that was never validated, writing nothing", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(CSV);
    // Mocked so the assertion proves the GATE stopped the write, not that the write crashed.
    vi.mocked(transactionRepo.importWithCategories).mockResolvedValue({
      imported: 2,
      skipped: 0,
      categorized: 0,
      categoriesCreated: [],
    });

    const result = await callTool(importTransactionsCsvTool, PLAN);

    expect(result.error).toBe("validation_required");
    expect(transactionRepo.importWithCategories).not.toHaveBeenCalled();
  });

  // A gate keyed on fileKey alone would wave through a retry that changed only the date format —
  // which is exactly how a re-import duplicates everything that already landed.
  it("refuses when any argument changed since validation — including dateFormat", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(CSV);
    vi.mocked(transactionRepo.importWithCategories).mockResolvedValue({
      imported: 2,
      skipped: 0,
      categorized: 0,
      categoriesCreated: [],
    });
    await callTool(validateCsvImportTool, PLAN);

    const result = await callTool(importTransactionsCsvTool, {
      ...PLAN,
      dateFormat: "dd/MM/yyyy HH:mm:ss",
    });

    expect(result.error).toBe("validation_required");
    expect(transactionRepo.importWithCategories).not.toHaveBeenCalled();
  });

  it("accepts a validated plan", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(CSV);
    vi.mocked(transactionRepo.importWithCategories).mockResolvedValue({
      imported: 2,
      skipped: 0,
      categorized: 0,
      categoriesCreated: [],
    });
    await callTool(validateCsvImportTool, PLAN);

    expect((await callTool(importTransactionsCsvTool, PLAN)).imported).toBe(2);
  });
});

describe("amounts", () => {
  // `fileKey` keeps each test's plan and its reported columns apart: both outlive a call.
  const plan = (fileKey: string, extra: object = {}) => ({
    fileKey,
    mapping: { amount: "Amount", note: "Note" },
    account: "CHECKING",
    currency: "EUR",
    ...extra,
  });
  const writtenAmounts = () =>
    vi.mocked(transactionRepo.importWithCategories).mock.calls[0][0].map((r) => r.amount);

  beforeEach(() => {
    vi.mocked(transactionRepo.importWithCategories).mockImplementation(async (rows) => ({
      imported: rows.length,
      skipped: 0,
      categorized: 0,
      categoriesCreated: [],
    }));
  });

  it("needs no question for a file with one plain style, and shows what it read", async () => {
    const csv = ["Note;Amount", "Rent;1.250,00", "Laptop;2.480,50", "Tea;0,10", "Tea;0,20"];
    vi.mocked(extractTextContent).mockResolvedValue(csv.join("\n"));

    const validated = await callTool(validateCsvImportTool, plan("a/plain.csv"));
    expect(validated.amounts).toEqual({
      decimalSeparator: ",",
      decidedBy: "file",
      directionFrom: "default",
      moneyOut: { rows: 4, total: 3730.8 },
      moneyIn: { rows: 0, total: 0 },
      largest: [
        { row: 2, inFile: "2.480,50", amount: 2480.5, type: "expense" },
        { row: 1, inFile: "1.250,00", amount: 1250, type: "expense" },
        { row: 4, inFile: "0,20", amount: 0.2, type: "expense" },
      ],
    });

    const imported = await callTool(importTransactionsCsvTool, plan("a/plain.csv"));
    expect(imported.amounts).toEqual(validated.amounts);
    expect(writtenAmounts()).toEqual([1250, 2480.5, 0.1, 0.2]);
  });

  it("stops on an unclear column, then reads it the way the owner says", async () => {
    vi.mocked(extractTextContent).mockResolvedValue("Note;Amount\nRent;1,250\nLaptop;2,480");

    const unclear = await callTool(validateCsvImportTool, plan("a/unclear.csv"));
    expect(unclear.error).toBe("amount_format_unclear");
    expect(unclear.message).toEqual(expect.stringContaining("ASK the user"));
    expect(unclear.examples).toEqual([
      { row: 1, inFile: "1,250", ifDotIsDecimal: 1250, ifCommaIsDecimal: 1.25 },
      { row: 2, inFile: "2,480", ifDotIsDecimal: 2480, ifCommaIsDecimal: 2.48 },
    ]);
    const refused = await callTool(importTransactionsCsvTool, plan("a/unclear.csv"));
    expect(refused.error).toBe("amount_format_unclear");
    expect(transactionRepo.importWithCategories).not.toHaveBeenCalled();

    const answered = plan("a/unclear.csv", { decimalSeparator: "." });
    const validated = await callTool(validateCsvImportTool, answered);
    expect(validated.amounts).toMatchObject({ decidedBy: "owner", moneyOut: { total: 3730 } });
    await callTool(importTransactionsCsvTool, answered);
    expect(writtenAmounts()).toEqual([1250, 2480]);
  });

  // Otherwise the agent could answer for the owner before anyone was asked.
  it("ignores a mark declared before the column was reported as unclear", async () => {
    vi.mocked(extractTextContent).mockResolvedValue("Note;Amount\nRent;1,250");
    const eager = plan("a/eager.csv", { decimalSeparator: "," });
    expect((await callTool(validateCsvImportTool, eager)).error).toBe("amount_format_unclear");
  });

  // The owner can answer before the first validation: the agent saw 1,250 in the sample rows.
  it("takes an answer the owner already gave on the second try, without another question", async () => {
    vi.mocked(extractTextContent).mockResolvedValue("Note;Amount\nRent;1,250");
    const answered = plan("a/asked-early.csv", { decimalSeparator: "." });

    const first = await callTool(validateCsvImportTool, answered);
    expect(first.error).toBe("amount_format_unclear");
    expect(first.message).toEqual(expect.stringContaining("Do not pick one yourself"));
    expect(first.message).toEqual(expect.stringContaining("Only if the user has already said"));
    expect(first.message).toEqual(expect.stringContaining("don't ask again"));

    const second = await callTool(validateCsvImportTool, answered);
    expect(second.amounts).toMatchObject({ decidedBy: "owner", moneyOut: { total: 1250 } });
  });

  it("does not let a declared mark accept a row the file leaves unclear", async () => {
    vi.mocked(extractTextContent).mockResolvedValue("Note;Amount\nA;1.500\nB;12.50\nC;3.10");
    const result = await callTool(
      validateCsvImportTool,
      plan("a/row.csv", { decimalSeparator: "." }),
    );
    expect(result.unparsableRows).toEqual([{ row: 1, reason: "amount_ambiguous" }]);
    expect(result.hint).toEqual(expect.stringContaining("ask the user what each amount is"));
  });

  it("turns down a mark the file contradicts", async () => {
    vi.mocked(extractTextContent).mockResolvedValue("Note;Amount\nRent;1.250,00");
    const result = await callTool(
      validateCsvImportTool,
      plan("a/contradicted.csv", { decimalSeparator: "." }),
    );
    expect(result.error).toBe("amount_format_contradicted");
  });

  it("treats a changed mark as a new plan", async () => {
    vi.mocked(extractTextContent).mockResolvedValue("Note;Amount\nRent;1,250");
    await callTool(validateCsvImportTool, plan("a/changed.csv"));
    await callTool(validateCsvImportTool, plan("a/changed.csv", { decimalSeparator: "." }));
    const result = await callTool(
      importTransactionsCsvTool,
      plan("a/changed.csv", { decimalSeparator: "," }),
    );
    expect(result.error).toBe("validation_required");
    expect(transactionRepo.importWithCategories).not.toHaveBeenCalled();
  });

  it("explains rows with more cells than the header", async () => {
    vi.mocked(extractTextContent).mockResolvedValue("Note,Amount\nRent,1,250.00\nTea,4.50");
    const result = await callTool(validateCsvImportTool, plan("a/extra.csv"));
    expect(result.unparsableRows).toEqual([{ row: 1, reason: "extra_columns" }]);
    expect(result.hint).toEqual(expect.stringContaining("export the file again"));
  });
});

describe("direction", () => {
  const plan = (fileKey: string, extra: object = {}) => ({
    fileKey,
    mapping: { amount: "Amount", note: "Note" },
    account: "CHECKING",
    currency: "EUR",
    ...extra,
  });
  const SIGNED = "Note;Amount\nCoffee;-4,50\nSalary;2.500,00\nRefund;29,99\nRent;-1.250,00";

  beforeEach(() => {
    vi.mocked(transactionRepo.importWithCategories).mockImplementation(async (rows) => ({
      imported: rows.length,
      skipped: 0,
      categorized: 0,
      categoriesCreated: [],
    }));
  });

  it("stops on a signed column, then imports it the way the owner says", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(SIGNED);

    const unclear = await callTool(validateCsvImportTool, plan("d/signed.csv"));
    expect(unclear.error).toBe("direction_unclear");
    expect(unclear.message).toEqual(expect.stringContaining("ASK the user"));
    expect(unclear.examples).toEqual([
      { row: 1, inFile: "-4,50", note: "Coffee" },
      { row: 2, inFile: "2.500,00", note: "Salary" },
    ]);
    const refused = await callTool(importTransactionsCsvTool, plan("d/signed.csv"));
    expect(refused.error).toBe("direction_unclear");
    expect(transactionRepo.importWithCategories).not.toHaveBeenCalled();

    const answered = plan("d/signed.csv", { amountSign: "negative_is_expense" });
    const validated = await callTool(validateCsvImportTool, answered);
    expect(validated.amounts).toMatchObject({
      directionFrom: "amount_sign",
      moneyOut: { rows: 2, total: 1254.5 },
      moneyIn: { rows: 2, total: 2529.99 },
    });
    await callTool(importTransactionsCsvTool, answered);
    const written = vi.mocked(transactionRepo.importWithCategories).mock.calls[0][0];
    expect(written.map((r) => [r.note, r.amount, r.type])).toEqual([
      ["Coffee", 4.5, "expense"],
      ["Salary", 2500, "income"],
      ["Refund", 29.99, "income"],
      ["Rent", 1250, "expense"],
    ]);
  });

  it("ignores an explanation given before the signs were reported", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(SIGNED);
    const eager = plan("d/eager.csv", { amountSign: "negative_is_expense" });
    expect((await callTool(validateCsvImportTool, eager)).error).toBe("direction_unclear");
  });

  // The agent can ask from the sample rows, before the first validation.
  it("takes an answer the owner already gave on the second try, without another question", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(SIGNED);
    const answered = plan("d/asked-early.csv", { amountSign: "negative_is_expense" });

    const first = await callTool(validateCsvImportTool, answered);
    expect(first.error).toBe("direction_unclear");
    expect(first.message).toEqual(expect.stringContaining("Do not pick one yourself"));
    expect(first.message).toEqual(expect.stringContaining("Only if the user has already said"));
    expect(first.message).toEqual(expect.stringContaining("don't ask again"));

    const second = await callTool(validateCsvImportTool, answered);
    expect(second.amounts).toMatchObject({ moneyOut: { rows: 2 }, moneyIn: { rows: 2 } });
  });

  it("treats a changed explanation as a new plan", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(SIGNED);
    await callTool(validateCsvImportTool, plan("d/changed.csv"));
    await callTool(
      validateCsvImportTool,
      plan("d/changed.csv", { amountSign: "negative_is_expense" }),
    );
    const result = await callTool(
      importTransactionsCsvTool,
      plan("d/changed.csv", { amountSign: "positive_is_expense" }),
    );
    expect(result.error).toBe("validation_required");
  });

  it("asks about the amounts first when both are unclear, then about the signs", async () => {
    vi.mocked(extractTextContent).mockResolvedValue("Note;Amount\nA;-1,250\nB;2,480");
    const first = await callTool(validateCsvImportTool, plan("d/both.csv"));
    expect(first.error).toBe("amount_format_unclear");
    const second = await callTool(
      validateCsvImportTool,
      plan("d/both.csv", { decimalSeparator: "." }),
    );
    expect(second.error).toBe("direction_unclear");
    const third = await callTool(
      validateCsvImportTool,
      plan("d/both.csv", { decimalSeparator: ".", amountSign: "negative_is_expense" }),
    );
    expect(third.amounts).toMatchObject({ moneyOut: { total: 1250 }, moneyIn: { total: 2480 } });
  });

  it("lists type values it doesn't know, and says to settle them before importing", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(
      "Note;Amount;Type\nShop;20,00;debit\nSalary;2.500,00;CRDT",
    );
    const result = await callTool(
      validateCsvImportTool,
      plan("d/types.csv", { mapping: { amount: "Amount", note: "Note", type: "Type" } }),
    );
    expect(result.unparsableRows).toEqual([{ row: 2, reason: "type_unrecognized" }]);
    expect(result.unrecognizedTypeValues).toEqual(["CRDT"]);
    expect(result.hint).toEqual(expect.stringContaining("add it to `typeValues`"));
  });
});

describe("import_transactions_csv — duplicate honesty", () => {
  const basePlan = {
    fileKey: "uploads/tx.csv",
    account: "CHECKING",
    dateFormat: "dd/MM/yyyy",
  };

  beforeEach(() => {
    vi.mocked(extractTextContent).mockResolvedValue(CSV);
    vi.mocked(transactionRepo.importWithCategories).mockResolvedValue({
      imported: 2,
      skipped: 0,
      categorized: 0,
      categoriesCreated: [],
    });
  });

  // Dedup keys on (source, externalId) and NULL never equals NULL in Postgres, so with no id
  // column nothing is deduplicated. A `skippedDuplicates: 0` would read as "checked, none found".
  it("says duplicate detection is UNAVAILABLE when no externalId is mapped", async () => {
    const result = await validateThenImport({ ...basePlan, mapping: MAPPING });

    expect(result.duplicateDetection).toBe("unavailable");
    expect(result.skippedDuplicates).toBeUndefined();
    expect(result.duplicateWarning).toEqual(expect.stringContaining("SECOND copy"));
  });

  it("reports detection as active when the file has a unique id column", async () => {
    const withId = [
      "Date,Libellé,Montant,Ref",
      "05/07/2026,Café du coin,4.50,tx-1",
      "06/07/2026,Boulangerie,3.20,tx-2",
    ].join("\n");
    vi.mocked(extractTextContent).mockResolvedValue(withId);

    const result = await validateThenImport({
      ...basePlan,
      mapping: { amount: "Montant", note: "Libellé", date: "Date", externalId: "Ref" },
    });

    expect(result.duplicateDetection).toBe("active");
    expect(result.duplicateWarning).toBeUndefined();
  });
});

describe("read_csv_rows", () => {
  const CSV6 = [
    "Date,Libellé,Montant",
    ...Array.from({ length: 6 }, (_, i) => `0${i + 1}/09/2026,Row ${i + 1},${i + 1}.00`),
  ].join("\n");

  it("returns the requested rows raw, each tagged with its number", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(CSV6);

    const result = await callTool(readCsvRowsTool, { fileKey: "uploads/tx.csv", rows: [2, 4] });

    expect(result.rows).toEqual([
      { row: 2, data: { Date: "02/09/2026", Libellé: "Row 2", Montant: "2.00" } },
      { row: 4, data: { Date: "04/09/2026", Libellé: "Row 4", Montant: "4.00" } },
    ]);
  });

  it("supports a contiguous range", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(CSV6);

    const result = await callTool(readCsvRowsTool, {
      fileKey: "uploads/tx.csv",
      start: 2,
      end: 3,
    });

    expect((result.rows as { row: number }[]).map((r) => r.row)).toEqual([2, 3]);
  });

  it("reports row numbers outside the file rather than returning nothing", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(CSV6);

    const result = await callTool(readCsvRowsTool, { fileKey: "uploads/tx.csv", rows: [99] });

    expect(result.missing).toEqual([99]);
    expect(result.totalRows).toBe(6);
    expect(result.hint_missing).toEqual(expect.stringContaining("1-based"));
  });

  it("asks for a row selection instead of dumping the file", async () => {
    vi.mocked(extractTextContent).mockResolvedValue(CSV6);

    const result = await callTool(readCsvRowsTool, { fileKey: "uploads/tx.csv" });

    expect(result.error).toBe("no_rows_requested");
  });
});
