import { TransactionType } from "@/types/finance";
import type { AmountMark } from "./amount";

/**
 * Whether each imported row is money in or out. Pure. A type column says it, or the sign of the
 * amount does once the owner has said what a minus means: a bank writes spending as -12.50, a card
 * statement often as 12.50. See docs/CSV_IMPORT_FLOW.md ("Direction").
 */

export type AmountSign = "negative_is_expense" | "positive_is_expense";

export type DirectionRefusal =
  /** The type cell is in neither list of `typeValues`. */
  | "type_unrecognized"
  /** The type says one thing and the sign another, like a negative purchase: often a refund. */
  | "sign_contradicts_type";

export interface DirectionRow {
  amount: number;
  mark: AmountMark | null;
  /** The type cell, trimmed. Unused without a type column. */
  typeText: string;
}

export interface DirectionOptions {
  hasTypeColumn: boolean;
  typeValues?: { expense: string[]; income: string[] };
  typeDefault?: TransactionType;
  amountSign?: AmountSign;
}

export type Directions =
  | {
      ok: true;
      /** `default`: the file doesn't say, so every row got the same direction. */
      from: "type_column" | "amount_sign" | "default";
      /** One per row, in order. */
      rows: (TransactionType | DirectionRefusal)[];
    }
  /** The signs differ and nothing says what they mean. Indexes into the rows, one per kind. */
  | { ok: false; examples: number[] };

const DEFAULT_TYPE_VALUES = {
  expense: ["expense", "debit", "out"],
  income: ["income", "credit", "in"],
};

const { expense, income } = TransactionType;
const isNegative = (row: DirectionRow) => row.mark === "-";
const markedType = (row: DirectionRow) =>
  row.mark === "CR" ? income : row.mark === "DR" ? expense : null;

function fromTypeColumn(
  rows: DirectionRow[],
  typeValues = DEFAULT_TYPE_VALUES,
): (TransactionType | DirectionRefusal)[] {
  const key = (text: string) => text.trim().toLowerCase();
  const values = {
    expense: new Set(typeValues.expense.map(key)),
    income: new Set(typeValues.income.map(key)),
  };

  // A type written with one sign throughout is fine whichever it is. A few against the rest are not.
  const signs = new Map<string, { negative: number; other: number }>();
  for (const row of rows) {
    if (row.amount === 0) continue;
    const count = signs.get(key(row.typeText)) ?? { negative: 0, other: 0 };
    if (isNegative(row)) count.negative++;
    else count.other++;
    signs.set(key(row.typeText), count);
  }

  return rows.map((row) => {
    const text = key(row.typeText);
    const type = values.income.has(text) ? income : values.expense.has(text) ? expense : null;
    if (!type) return "type_unrecognized";
    if (row.amount === 0) return type;
    const { negative, other } = signs.get(text)!;
    const against = isNegative(row) ? other >= negative : negative >= other;
    const marked = markedType(row);
    return (against && negative > 0 && other > 0) || (marked && marked !== type)
      ? "sign_contradicts_type"
      : type;
  });
}

export function decideDirections(rows: DirectionRow[], opts: DirectionOptions): Directions {
  if (opts.hasTypeColumn) {
    return { ok: true, from: "type_column", rows: fromTypeColumn(rows, opts.typeValues) };
  }

  // CR and DR speak for themselves; every other row needs its sign explained.
  const kinds = { negative: [] as number[], positive: [] as number[], marked: [] as number[] };
  let explicitPlus = false;
  rows.forEach((row, i) => {
    if (row.amount === 0) return;
    if (markedType(row)) kinds.marked.push(i);
    else if (isNegative(row)) kinds.negative.push(i);
    else kinds.positive.push(i);
    if (row.mark === "+") explicitPlus = true;
  });

  if (opts.amountSign) {
    const negative = opts.amountSign === "negative_is_expense" ? expense : income;
    const positive = negative === expense ? income : expense;
    return {
      ok: true,
      from: "amount_sign",
      rows: rows.map((row) => markedType(row) ?? (isNegative(row) ? negative : positive)),
    };
  }

  const present = [kinds.negative, kinds.positive, kinds.marked].filter((k) => k.length > 0);
  if (present.length > 1 || explicitPlus) return { ok: false, examples: present.map((k) => k[0]) };

  const fallback = opts.typeDefault ?? expense;
  return {
    ok: true,
    from: kinds.marked.length > 0 ? "amount_sign" : "default",
    rows: rows.map((row) => markedType(row) ?? fallback),
  };
}
