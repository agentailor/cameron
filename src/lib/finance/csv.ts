import Papa from "papaparse";
import { parse as parseDateFns, isValid } from "date-fns";
import { Account, TransactionType } from "@/types/finance";
import type { ImportRow } from "@/lib/repositories/transactionTypes";
import { DEFAULT_CURRENCY } from "@/lib/config/catalog";
import {
  detectAmountFormat,
  readAmount,
  type AmountFormat,
  type AmountRefusal,
  type DecimalSeparator,
} from "./amount";
import { decideDirections, type AmountSign, type DirectionRefusal } from "./direction";

/**
 * CSV import internals. Kept separate from the agent tools so the parsing/normalization logic
 * can be iterated on independently. Amounts are read by ./amount.
 *
 * NOTE: source-agnostic. This treats the input as a generic localized CSV / bank export. No
 * assumptions are baked in about any specific product's column names — the caller (the agent)
 * supplies the column mapping.
 */

/** The mapping the agent produces from inspecting the CSV: our field <- their column header. */
export interface ColumnMapping {
  /** Column holding the amount (in the file's own number format). Required. */
  amount: string;
  /** Column holding the human-readable note/label. Required. */
  note: string;
  /** Column indicating expense vs income. Without it the amount's sign decides (./direction). */
  type?: string;
  /** Column holding the transaction date. Optional; rows with no date column default to now(). */
  date?: string;
  /** Column holding the category name. Optional. */
  category?: string;
  /** Column holding the merchant/payee. Optional. */
  merchant?: string;
  /** Column holding a longer description. Optional. */
  description?: string;
  /** Column holding a source-native unique id (used to dedup). Optional but recommended. */
  externalId?: string;
}

export interface ImportOptions {
  mapping: ColumnMapping;
  account: Account;
  currency?: string;
  /** Direction of every row when the file has no `type` column and its amounts share one sign. */
  typeDefault?: TransactionType;
  /** How the `type` column's raw values map to our enum (case-insensitive). */
  typeValues?: { expense: string[]; income: string[] };
  /**
   * date-fns format of the date column, read by the agent from the sample (e.g. "dd/MM/yyyy",
   * "dd/MM/yyyy HH:mm:ss", "yyyy-MM-dd"). Required to parse dates deterministically — without it
   * we can't tell "05/07" (5 Jul) from "05/07" (May 7). Rows whose date doesn't match are reported.
   */
  dateFormat?: string;
  /** What a minus means, for a file with no type column. The owner's answer. */
  amountSign?: AmountSign;
  /** The owner's answer, only for a file whose amounts don't settle it (see ./amount). */
  decimalSeparator?: DecimalSeparator;
  source?: string; // provenance tag; defaults to "csv"
}

/**
 * THE row-numbering convention for every payload that names a row: 1-based over DATA rows,
 * excluding the header. Must be obeyed everywhere — an off-by-one makes the agent "correct" a
 * NEIGHBOURING transaction.
 */
export function dataRowNumber(recordIndex: number): number {
  return recordIndex + 1;
}

/** A row skipped because its date couldn't be parsed with the declared format. */
export interface BadDateRow {
  /** Row number under {@link dataRowNumber}. */
  row: number;
  /** The raw date string that failed. */
  value: string;
}

/**
 * A row skipped because its amount couldn't be read safely, its note was empty, or its cells don't
 * line up with the header. Carries the row NUMBER, not the row: content comes from `read_csv_rows`.
 */
export interface UnparsableRow {
  /** Row number under {@link dataRowNumber}. */
  row: number;
  /** Which requirement failed, so the agent can tell a junk row from a mapping mistake. */
  reason: AmountRefusal | DirectionRefusal | "note_missing" | "extra_columns";
}

export interface CsvPreview {
  headers: string[];
  sampleRows: Record<string, string>[];
  totalRows: number;
}

/** The mapping keys whose VALUES are file column headers (as opposed to config like `account`). */
const MAPPING_COLUMN_KEYS: (keyof ColumnMapping)[] = [
  "amount",
  "note",
  "type",
  "date",
  "category",
  "merchant",
  "description",
  "externalId",
];

/**
 * Return any mapping columns that aren't real file headers. Such a value reads as `undefined` for
 * every row and would drop the field silently, so the caller rejects the import instead.
 */
export function validateMapping(
  headers: string[],
  mapping: ColumnMapping,
): { unknownColumns: { field: string; column: string }[] } {
  const headerSet = new Set(headers);
  const unknownColumns: { field: string; column: string }[] = [];
  for (const key of MAPPING_COLUMN_KEYS) {
    const column = mapping[key];
    if (column && !headerSet.has(column)) {
      unknownColumns.push({ field: key, column });
    }
  }
  return { unknownColumns };
}

/** Headers present in the file that the mapping did NOT use — surfaced so nothing is dropped silently. */
export function unmappedHeaders(headers: string[], mapping: ColumnMapping): string[] {
  const used = new Set(
    MAPPING_COLUMN_KEYS.map((k) => mapping[k]).filter((v): v is string => Boolean(v)),
  );
  return headers.filter((h) => !used.has(h));
}

/**
 * Parse raw CSV text into typed records plus the parsed header row. `fields` comes from Papa's
 * metadata, so a header-only file still reports its headers (deriving them from the first record
 * would report none, making "no data" indistinguishable from "not a CSV").
 */
function parseRecords(csvText: string): { records: Record<string, string>[]; fields: string[] } {
  const result = Papa.parse<Record<string, string>>(csvText, {
    header: true,
    skipEmptyLines: true,
  });
  return { records: result.data, fields: result.meta.fields ?? [] };
}

/**
 * Inspect a CSV: return only the headers, the first few sample rows, and a total count.
 * This is all the agent ever sees — never the full data set.
 */
export function inspectCsv(csvText: string, sampleSize = 5): CsvPreview {
  const { records, fields } = parseRecords(csvText);
  return {
    headers: fields,
    sampleRows: records.slice(0, sampleSize),
    totalRows: records.length,
  };
}

/**
 * Whether the row holds more cells than the header names. An unquoted amount like 1,250.00 in a
 * comma-separated file splits in two and shifts every cell after it, so nothing in the row can be
 * trusted. Empty extra cells are only a trailing delimiter.
 */
function hasExtraCells(record: Record<string, unknown>): boolean {
  const extra = record.__parsed_extra; // where Papa puts them
  return Array.isArray(extra) && extra.some((cell) => String(cell).trim() !== "");
}

const DATE_MISSING = Symbol("date-missing");
const DATE_INVALID = Symbol("date-invalid");

/**
 * Strip the time portion of a date-fns pattern, or null when there is no time part to strip.
 * Backs ONE retry in `parseDate`, so a file mixing timestamped and date-only values imports whole.
 * Truncating only drops precision — it never reinterprets field order.
 */
export function dateFormatWithoutTime(format: string): string | null {
  // Time field symbols in date-fns: h/H/K/k (hour), m (minute), s (second), S (fraction),
  // a/b/B (day period), z/Z/O/X/x (zone). Quoted literals ('...') are left alone.
  const firstTimeToken = format.search(/[hHKkmsSabBzZOXx]/);
  if (firstTimeToken === -1) return null;
  // Drop trailing separators ("dd/MM/yyyy " -> "dd/MM/yyyy") so the pattern ends cleanly.
  const dateOnly = format.slice(0, firstTimeToken).replace(/[\s,;:/.T'-]+$/, "");
  return dateOnly.length > 0 ? dateOnly : null;
}

function toUtc(local: Date): Date {
  // Reinterpret the parsed wall-clock components as UTC so the stored calendar day matches what
  // the file says regardless of server timezone (local-midnight → UTC would slip the date a day).
  return new Date(
    Date.UTC(
      local.getFullYear(),
      local.getMonth(),
      local.getDate(),
      local.getHours(),
      local.getMinutes(),
      local.getSeconds(),
    ),
  );
}

/**
 * Parse a date string with the caller-supplied format. Returns the parsed date plus whether the
 * time had to be defaulted, or DATE_MISSING (nothing to parse), or DATE_INVALID (doesn't match the
 * format — the caller reports it, never substitutes now()).
 *
 * A value that fails the full pattern is retried ONCE with the time tokens removed; such a row
 * lands at 00:00:00 and is counted in `datesWithoutTime`.
 */
function parseDate(
  raw: string | undefined,
  format?: string,
): { date: Date; timeDefaulted: boolean } | typeof DATE_MISSING | typeof DATE_INVALID {
  const value = raw?.trim();
  if (!value) return DATE_MISSING;
  // Without a declared format we cannot disambiguate DD/MM from MM/DD — refuse to guess.
  if (!format) return DATE_INVALID;

  const local = parseDateFns(value, format, new Date());
  if (isValid(local)) return { date: toUtc(local), timeDefaulted: false };

  // The declared format carried a time the row doesn't: retry date-only rather than lose the row.
  const dateOnlyFormat = dateFormatWithoutTime(format);
  if (dateOnlyFormat) {
    const dateOnly = parseDateFns(value, dateOnlyFormat, new Date());
    if (isValid(dateOnly)) {
      // Force midnight: the reference date supplies today's time for absent tokens.
      dateOnly.setHours(0, 0, 0, 0);
      return { date: toUtc(dateOnly), timeDefaulted: true };
    }
  }
  return DATE_INVALID;
}

/** The outcome of mapping a file: the rows to write, plus every row refused and why. */
export interface MappedCsv {
  rows: ImportRow[];
  /** For each of `rows`, in order: where it came from and how its amount was written. */
  sources: { row: number; amountText: string }[];
  /** How the amount column was read. Not `ok`: nothing was mapped, the owner has to say. */
  amountFormat: AmountFormat;
  /** Where each row's direction came from. Not `ok`: nothing was mapped, the owner has to say. */
  direction:
    | { ok: true; from: "type_column" | "amount_sign" | "default" }
    | { ok: false; examples: { row: number; amountText: string; note: string }[] };
  /** Distinct type values in neither list, as the file writes them. */
  unrecognizedTypes: string[];
  /** Rows refused because of their amount, an empty note, or cells that don't line up. */
  unparsableRows: UnparsableRow[];
  /** Rows refused because the date didn't match the declared format (even date-only). */
  badDateRows: BadDateRow[];
  /** Rows that parsed only after dropping the format's time part, so they sit at 00:00:00. */
  datesWithoutTime: number;
  headers: string[];
}

/**
 * Apply a column mapping to raw CSV text, producing {@link ImportRow}s ready for the repository's
 * atomic importer, plus a full accounting of every row refused.
 *
 * Refused rows carry their ROW NUMBER ({@link dataRowNumber}) so they can be recovered one at a
 * time. A row whose date can't be parsed is NEVER dated now(). Categories pass through as NAMES.
 */
export function mapCsvToTransactions(csvText: string, opts: ImportOptions): MappedCsv {
  const { mapping } = opts;
  const { records, fields: headers } = parseRecords(csvText);
  const rows: ImportRow[] = [];
  const sources: MappedCsv["sources"] = [];
  const badDateRows: BadDateRow[] = [];
  const unparsableRows: UnparsableRow[] = [];
  let datesWithoutTime = 0;

  // One entry per record, so an example's index is its record. A shifted row's cell isn't evidence.
  const amountFormat = detectAmountFormat(
    records.map((rec) => (hasExtraCells(rec) ? undefined : rec[mapping.amount])),
    opts.decimalSeparator,
  );
  const mapped: MappedCsv = {
    rows,
    sources,
    amountFormat,
    direction: { ok: true, from: "default" },
    unrecognizedTypes: [],
    unparsableRows,
    badDateRows,
    datesWithoutTime: 0,
    headers,
  };
  if (!amountFormat.ok) return mapped;

  const reads = records.map((rec) =>
    hasExtraCells(rec)
      ? { refused: "extra_columns" as const }
      : readAmount(rec[mapping.amount], amountFormat),
  );
  // From every readable amount: a refund on a row with a bad date still shows what a minus means.
  const readable = reads.flatMap((read, i) => ("refused" in read ? [] : [{ ...read, i }]));
  const typeText = (i: number) => (mapping.type ? (records[i][mapping.type] ?? "").trim() : "");
  const directions = decideDirections(
    readable.map(({ amount, mark, i }) => ({ amount, mark, typeText: typeText(i) })),
    {
      hasTypeColumn: Boolean(mapping.type),
      typeValues: opts.typeValues,
      typeDefault: opts.typeDefault,
      amountSign: opts.amountSign,
    },
  );
  if (!directions.ok) {
    const examples = directions.examples.map((index) => {
      const { i } = readable[index];
      const rec = records[i];
      return {
        row: dataRowNumber(i),
        amountText: rec[mapping.amount].trim(),
        note: rec[mapping.note]?.trim() ?? "",
      };
    });
    return { ...mapped, direction: { ok: false, examples } };
  }
  const directionOf = new Map(readable.map(({ i }, index) => [i, directions.rows[index]]));
  const unrecognizedTypes = new Set<string>();

  records.forEach((rec, i) => {
    const refuse = (reason: UnparsableRow["reason"]) =>
      unparsableRows.push({ row: dataRowNumber(i), reason });
    const read = reads[i];
    if ("refused" in read) return refuse(read.refused);
    const note = mapping.note ? rec[mapping.note]?.trim() : "";
    if (!note) return refuse("note_missing");
    const { amount } = read;
    const type = directionOf.get(i)!;
    if (type === "type_unrecognized") unrecognizedTypes.add(typeText(i));
    if (type === "type_unrecognized" || type === "sign_contradicts_type") return refuse(type);

    const rawDate = mapping.date ? rec[mapping.date] : undefined;
    const parsed = parseDate(rawDate, opts.dateFormat);
    if (parsed === DATE_INVALID) {
      // A date column was mapped but this row's value doesn't match the format. Report, don't guess.
      badDateRows.push({ row: dataRowNumber(i), value: (rawDate ?? "").trim() });
      return;
    }
    let occurredAt: Date;
    if (parsed === DATE_MISSING) {
      occurredAt = new Date();
    } else {
      occurredAt = parsed.date;
      if (parsed.timeDefaulted) datesWithoutTime++;
    }

    sources.push({ row: dataRowNumber(i), amountText: rec[mapping.amount].trim() });
    rows.push({
      occurredAt,
      amount,
      type,
      note,
      currency: opts.currency ?? DEFAULT_CURRENCY,
      description: mapping.description ? (rec[mapping.description] ?? null) : null,
      merchant: mapping.merchant ? (rec[mapping.merchant] ?? null) : null,
      account: opts.account,
      source: opts.source ?? "csv",
      externalId: mapping.externalId ? (rec[mapping.externalId] ?? null) : null,
      categoryName: mapping.category ? (rec[mapping.category] ?? null) : null,
    });
  });

  return {
    ...mapped,
    direction: { ok: true, from: directions.from },
    unrecognizedTypes: [...unrecognizedTypes],
    datesWithoutTime,
  };
}

/**
 * Read specific data rows by number, raw and keyed by header — the recovery primitive behind
 * `read_csv_rows`. Raw rather than mapped, because a row is usually read BECAUSE mapping it failed.
 * Bounded. Row numbers outside the file come back in `missing`, never silently dropped.
 */
export function readCsvRows(
  csvText: string,
  rowNumbers: number[],
  limit: number,
): {
  rows: { row: number; data: Record<string, string> }[];
  missing: number[];
  truncated: boolean;
  totalRows: number;
  headers: string[];
} {
  const { records, fields: headers } = parseRecords(csvText);
  // Sorted + de-duplicated so the caller gets a stable, predictable page.
  const wanted = [...new Set(rowNumbers)].sort((a, b) => a - b);

  const missing = wanted.filter((n) => n < 1 || n > records.length);
  const present = wanted.filter((n) => n >= 1 && n <= records.length);
  const page = present.slice(0, limit);

  return {
    // Echo each row's number beside its content, so a numbering mismatch is self-evident.
    rows: page.map((n) => ({ row: n, data: records[n - 1] })),
    missing,
    truncated: present.length > page.length,
    totalRows: records.length,
    headers,
  };
}
