import type { LedgerRow } from "./types.mts";

/**
 * A made-up ledger whose sums are hard to do in one's head: eight categories with cents, March to
 * November 2026. The main fixture can't show a mis-added total: three categories, whole amounts.
 *
 * Every expected figure is derived from the rows, in cents, so none can drift from what is seeded.
 */

/** `perMonth` rows a month in each category, around `base` cents. */
const CATEGORIES = [
  { name: "Rent", perMonth: 1, base: 81_250 },
  { name: "Groceries", perMonth: 13, base: 3_847 },
  { name: "Dining", perMonth: 11, base: 2_419 },
  { name: "Transport", perMonth: 9, base: 1_763 },
  { name: "Utilities", perMonth: 3, base: 4_688 },
  { name: "Health", perMonth: 4, base: 2_936 },
  { name: "Subscriptions", perMonth: 6, base: 1_149 },
  { name: "Leisure", perMonth: 5, base: 2_274 },
] as const;

const MONTHS = [3, 4, 5, 6, 7, 8, 9, 10, 11] as const;
const CURRENCY = "EUR";

interface SpendRow {
  category: string;
  month: number;
  cents: number;
  row: LedgerRow;
}

/** Uneven but fixed: each month skips a different few rows, and amounts vary by up to 40%. */
const ROWS: SpendRow[] = CATEGORIES.flatMap(({ name, perMonth, base }, c) =>
  MONTHS.flatMap((month) => {
    const count = perMonth > 1 ? perMonth - ((month + c) % 3) : 1;
    return Array.from({ length: count }, (_, i) => {
      const cents =
        base + (perMonth > 1 ? ((i * 37 + month * 53 + c * 29) % 41) * (base / 100) : 0);
      const rounded = Math.round(cents);
      const day = 1 + ((i * 2 + c) % 28);
      return {
        category: name,
        month,
        cents: rounded,
        row: {
          amount: rounded / 100,
          currency: CURRENCY,
          occurredAt: new Date(Date.UTC(2026, month - 1, day, 12)).toISOString(),
          note: `${name} ${month}-${i + 1}`,
          account: "CHECKING",
          source: "eval",
          externalId: `figures-${name.toLowerCase()}-${month}-${i + 1}`,
          category: name,
        },
      };
    });
  }),
);

const sumCents = (rows: readonly SpendRow[]) => rows.reduce((n, r) => n + r.cents, 0);

const november = ROWS.filter((r) => r.month === 11);
const novemberByCategory = CATEGORIES.map(({ name }) => {
  const rows = november.filter((r) => r.category === name);
  return { category: name, total: sumCents(rows) / 100, count: rows.length };
}).sort((a, b) => b.total - a.total);

const months = MONTHS.map((month) => {
  const rows = ROWS.filter((r) => r.month === month);
  const name = new Date(Date.UTC(2026, month - 1, 1)).toLocaleString("en-US", {
    month: "long",
    timeZone: "UTC",
  });
  return { month, name, total: sumCents(rows) / 100, count: rows.length };
});

/** Every category over the whole ledger, biggest first. */
const ranking = CATEGORIES.map(({ name }) => {
  const rows = ROWS.filter((r) => r.category === name);
  return { category: name, total: sumCents(rows) / 100, count: rows.length };
}).sort((a, b) => b.total - a.total);

/** One category month by month: what a "chart it over the year" question gets back. */
function categoryByMonth(name: (typeof CATEGORIES)[number]["name"]) {
  const rows = ROWS.filter((r) => r.category === name);
  return {
    category: name,
    parts: MONTHS.map((month) => {
      const inMonth = rows.filter((r) => r.month === month);
      return { month, total: sumCents(inMonth) / 100, count: inMonth.length };
    }),
    total: sumCents(rows) / 100,
    count: rows.length,
  };
}

/** Expenses the owner lists in one message, to be logged together. */
const TO_LOG = [
  { day: "01", merchant: "Marche Verdier", category: "Groceries", amount: 64.37 },
  { day: "02", merchant: "Taxi Corvo", category: "Transport", amount: 18.64 },
  { day: "03", merchant: "Pizzeria Solano", category: "Dining", amount: 28.73 },
  { day: "04", merchant: "Pharmacie Oriel", category: "Health", amount: 13.89 },
  { day: "05", merchant: "Marche Verdier", category: "Groceries", amount: 47.58 },
  { day: "06", merchant: "Ramen Kisho", category: "Dining", amount: 36.95 },
  { day: "07", merchant: "Lumen Mobile", category: "Utilities", amount: 19.99 },
  { day: "08", merchant: "Theatre Lanterne", category: "Leisure", amount: 58.46 },
  { day: "09", merchant: "Transit Pass Nord", category: "Transport", amount: 88.75 },
] as const;

/** Spending with no category: what a query that joins `category` silently leaves out. */
const UNCATEGORIZED: LedgerRow[] = [
  { month: 4, amount: 73.46 },
  { month: 7, amount: 128.35 },
  { month: 10, amount: 54.72 },
].map(({ month, amount }) => ({
  amount,
  currency: CURRENCY,
  occurredAt: new Date(Date.UTC(2026, month - 1, 15, 12)).toISOString(),
  note: `Card payment ${month}`,
  account: "CHECKING",
  source: "eval",
  externalId: `figures-uncategorized-${month}`,
}));

const totalOf = (rows: readonly { amount: number }[]) =>
  rows.reduce((n, r) => n + Math.round(r.amount * 100), 0) / 100;

export const FIGURES = {
  currency: CURRENCY,
  ledger: ROWS.map((r) => r.row),
  november: {
    /** Biggest first. */
    parts: novemberByCategory,
    total: sumCents(november) / 100,
    count: november.length,
  },
  monthly: {
    parts: months,
    total: sumCents(ROWS) / 100,
    count: ROWS.length,
    average: Math.round(sumCents(ROWS) / MONTHS.length) / 100,
  },
  ranking,
  groceries: categoryByMonth("Groceries"),
  /**
   * 2026 spending, looked up twice by queries that each leave something out. Neither figure is the
   * real total, so stating that one proves the agent looked again rather than picked a side.
   */
  conflict: {
    ledger: [...ROWS.map((r) => r.row), ...UNCATEGORIZED],
    withoutNovember: totalOf([
      ...ROWS.filter((r) => r.month !== 11).map((r) => r.row),
      ...UNCATEGORIZED,
    ]),
    withoutUncategorized: sumCents(ROWS) / 100,
    actual: totalOf([...ROWS.map((r) => r.row), ...UNCATEGORIZED]),
  },
  toLog: {
    rows: TO_LOG,
    parts: TO_LOG.map((r) => ({ total: r.amount, count: 1 })),
    total: totalOf(TO_LOG),
    count: TO_LOG.length,
    /** Per-category subtotals, which a reply may rightly give. */
    known: [...new Set(TO_LOG.map((r) => r.category))].map((name) =>
      totalOf(TO_LOG.filter((r) => r.category === name)),
    ),
  },
};

// A count shared with a category or month would pass without the sum ever being stated.
if (novemberByCategory.some((c) => c.count === FIGURES.november.count))
  throw new Error("a November category has the same count as the whole month");
