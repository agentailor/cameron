import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { runReadOnlyQuery, type QueryResult } from "@/lib/repositories/analyticsRepository";
import {
  validateSelect,
  enforceLimit,
  MAX_SQL_ROWS,
  INSUFFICIENT_PRIVILEGE,
  QueryError,
} from "@/lib/finance/sqlGuard";

/**
 * Analytics tools for open-ended aggregate questions the fixed queries can't answer. Both are
 * read-only and auto-approve; `run_sql` cannot mutate — see the guard stack in `sqlGuard.ts` and
 * `analyticsRepository.ts`.
 */

// Curated (not introspected) so it can encode conventions information_schema can't (direction via
// `type`). TODO(scale): derive column lists from Drizzle metadata when the schema
// outgrows a hand-written doc. These keys must match the `cameron_analytics` grants in `drizzle/`
// (pinned by analytics.test.ts).
interface ColumnDoc {
  name: string;
  type: string;
  nullable: boolean;
  note?: string;
}
interface TableDoc {
  table: string;
  description: string;
  columns: ColumnDoc[];
}

export const TABLES: Record<string, TableDoc> = {
  transaction: {
    table: "transaction",
    description: "The system of record — one row per transaction.",
    columns: [
      { name: "id", type: "text", nullable: false, note: "primary key" },
      {
        name: "occurred_at",
        type: "timestamp",
        nullable: false,
        note: "when it happened — use for date filters/grouping",
      },
      {
        name: "amount",
        type: "numeric(14,2)",
        nullable: false,
        note: "ALWAYS POSITIVE, major units (12.50) — use as-is. Direction is `type`, NOT the sign.",
      },
      { name: "type", type: "enum('expense','income')", nullable: false },
      { name: "note", type: "text", nullable: false, note: "short human label" },
      { name: "currency", type: "text", nullable: false, note: "ISO code, e.g. 'USD','EUR'" },
      { name: "description", type: "text", nullable: true },
      { name: "merchant", type: "text", nullable: true },
      {
        name: "category_id",
        type: "text",
        nullable: true,
        note: "FK -> category.id; NULL = uncategorized",
      },
      { name: "account", type: "enum('CHECKING','SAVINGS','CREDIT','CASH')", nullable: false },
      {
        name: "source",
        type: "text",
        nullable: false,
        note: "provenance: 'manual' | 'csv' | 'demobank'",
      },
      { name: "external_id", type: "text", nullable: true, note: "source-native id" },
      {
        name: "created_at",
        type: "timestamp",
        nullable: false,
        note: "row insert time — usually prefer occurred_at",
      },
      { name: "updated_at", type: "timestamp", nullable: false },
    ],
  },
  category: {
    table: "category",
    description: "Transaction categories.",
    columns: [
      { name: "id", type: "text", nullable: false, note: "primary key" },
      { name: "name", type: "text", nullable: false, note: "unique" },
      { name: "icon", type: "text", nullable: true },
      { name: "color", type: "text", nullable: true },
    ],
  },
};

const CONVENTIONS = [
  "Spend total: SUM(amount) with type = 'expense'.",
  "Category names: JOIN category c ON c.id = t.category_id; NULL category_id is uncategorized (COALESCE(c.name,'Uncategorized')).",
  "Date ranges: filter on occurred_at (e.g. occurred_at >= date_trunc('month', now()) - interval '1 month').",
  "Amounts are already in major units (12.50), like every other tool — never divide or multiply them.",
];

export const describeFinanceSchema = tool(
  async (input) => {
    const requested = input.table;
    const tables = requested ? [TABLES[requested]].filter(Boolean) : Object.values(TABLES);
    if (requested && tables.length === 0) {
      return JSON.stringify({
        error: `Unknown table "${requested}"`,
        availableTables: Object.keys(TABLES),
      });
    }
    return JSON.stringify({ tables, conventions: CONVENTIONS });
  },
  {
    name: "describe_finance_schema",
    description:
      "Return the structured schema of the finance tables (transaction, category) — columns, types, " +
      "enums, and the key conventions (amounts are positive, in major units; direction is the `type` " +
      "column). Optionally pass `table` to get just one table's columns (keeps context small). Call " +
      "this before writing a query with `run_sql` so your SQL is correct.",
    schema: z.object({
      table: z
        .enum(["transaction", "category"])
        .optional()
        .describe("Limit the result to a single table; omit to get all finance tables"),
    }),
  },
);

/**
 * An aggregate over zero rows returns NULL, and that payload is identical whether the filtered name
 * exists or not — so the agent has to guess unless the result says which it is.
 */
function emptyResultNote(result: QueryResult): string | undefined {
  if (result.rowCount === 0) {
    return (
      "No rows matched. This does NOT confirm the filtered values exist — a typo or an unknown " +
      "category/account/merchant name also returns nothing. Check the spelling against the data " +
      "(e.g. `list_categories`) before telling the user they have no such records."
    );
  }
  const onlyRow = result.rowCount === 1 ? result.rows[0] : undefined;
  const values = onlyRow ? Object.values(onlyRow) : [];
  // `every` on an empty object is vacuously true — require at least one column.
  if (values.length > 0 && values.every((v) => v === null)) {
    return (
      "Every value is NULL, which is what an aggregate returns when NO rows matched — it is not a " +
      "zero balance. This does NOT confirm the filtered values exist; an unknown category/account " +
      "name gives the same NULL. Check the spelling against the data (e.g. `list_categories`) " +
      "before reporting an empty result to the user."
    );
  }
  return undefined;
}

/**
 * Models compute figures across the rows themselves (a count, the lowest month) and get some wrong,
 * whatever the prompt says, so the result repeats the rule just before the answer. Not in `note`:
 * the chat shows that one to the owner as a warning.
 */
const BEFORE_ANSWERING =
  "A figure across these rows (total, count, highest, lowest…) that isn't in a column here needs " +
  "its own query before you state it.";

export const runSql = tool(
  async (input) => {
    const verdict = validateSelect(input.query);
    if (!verdict.ok) {
      return JSON.stringify({ error: verdict.reason });
    }
    const bounded = enforceLimit(input.query, MAX_SQL_ROWS);
    try {
      const result = await runReadOnlyQuery(bounded, MAX_SQL_ROWS);
      // Mutually exclusive: a truncated result has rows by definition.
      const note = result.truncated
        ? `Results were capped at ${MAX_SQL_ROWS} rows, so this is a PARTIAL result — do ` +
          "not treat it as complete. Aggregate in SQL instead (GROUP BY / SUM / COUNT), " +
          "add a narrower WHERE, or use ORDER BY with an explicit LIMIT for a top-N."
        : emptyResultNote(result);
      return JSON.stringify({
        ...result,
        ...(note ? { note } : {}),
        ...(result.rowCount > 1 ? { beforeAnswering: BEFORE_ANSWERING } : {}),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // The analytics role's grants refused it — rewriting the SQL won't help, so say so.
      if (err instanceof QueryError && err.code === INSUFFICIENT_PRIVILEGE) {
        return JSON.stringify({
          error:
            "That table isn't available to run_sql. Only the finance tables can be queried — " +
            "call `describe_finance_schema` for their columns.",
          availableTables: Object.keys(TABLES),
          detail: message,
        });
      }
      // Surface the DB error text (e.g. unknown column) so the agent can fix its query.
      return JSON.stringify({ error: `Query failed: ${message}` });
    }
  },
  {
    name: "run_sql",
    description:
      "Run a single READ-ONLY SQL SELECT against the finance tables and get bounded results. Use " +
      "this for aggregate/analytical questions (totals, top-N, group-by, per-month) that " +
      "`query_transactions` can't answer. Rules: SELECT only (no INSERT/UPDATE/DELETE/DDL — they " +
      "are rejected and cannot run anyway); one statement; results are capped at " +
      `${MAX_SQL_ROWS} rows. If you will state an overall total, count, average or share, have the ` +
      "query return it too (e.g. `SUM(SUM(amount)) OVER ()` beside a GROUP BY) instead of working " +
      "it out from the rows. Amounts are POSITIVE, in major units (use as-is). Call " +
      "`describe_finance_schema` first to get columns and conventions. JOIN category for names.",
    schema: z.object({
      query: z
        .string()
        .min(1)
        .describe("A single read-only SQL SELECT statement over the transaction/category tables"),
    }),
  },
);

/** Analytics tools, registered into the agent in agent/index.ts. Read-only (not gated). */
export const analyticsTools = [describeFinanceSchema, runSql];
