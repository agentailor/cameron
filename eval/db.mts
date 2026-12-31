import { execSync } from "node:child_process";
import { Client } from "pg";
import { DATABASE } from "./config.mts";
import { seed } from "./seed.mts";
import type { LedgerRow, MemorySeed, OwnTaskSeed } from "./types.mts";

/** Puts the sandbox database in a known state. Isolation itself is `compose.eval.yaml`'s job. */

/** Truncated together so FK order doesn't matter. */
const SEEDED_TABLES = ["transaction", "category"] as const;

/**
 * Everything wiped between runs. `config` is not seeded but MUST be cleared: a case that sets the
 * owner's currency would otherwise leave it set, and the next case — whose whole point is an
 * unestablished setting — would start already answered. `document` holds which files were logged;
 * `memory`, what the owner asked Cameron to remember.
 *
 * `security_event` is deliberately absent: its trigger refuses TRUNCATE, nothing a case grades reads
 * it, and it has no foreign key for CASCADE to follow. See docs/SECURITY_LOG.md.
 */
const RESET_TABLES = [...SEEDED_TABLES, "config", "document", "memory", "task"] as const;

/** Tables a grader is allowed to count. Keeps an arbitrary string out of an interpolated query. */
export type CountableTable = (typeof SEEDED_TABLES)[number];

async function withClient<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  // Without a limit, a connection that never opens hangs the run instead of failing it.
  const client = new Client({ connectionString: DATABASE.url, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** This module TRUNCATEs — refuse any database that isn't the sandbox. */
function assertEvalDatabase(): void {
  const name = new URL(DATABASE.url).pathname.replace(/^\//, "");
  if (name !== DATABASE.name) {
    throw new Error(
      `Refusing to run: eval database must be "${DATABASE.name}", got "${name}". ` +
        `Evals TRUNCATE the database they connect to. Check DATABASE_URL / .env.eval.`,
    );
  }
}

/**
 * Migrate, then wipe. Runs before each eval, not after: a crashed run would otherwise leave rows
 * that become the next run's fixture. Safe on an empty or dirty database.
 */
export async function prepareDatabase(): Promise<{ name: string }> {
  assertEvalDatabase();

  // Connect first: drizzle-kit exits without saying why it failed.
  const { port } = new URL(DATABASE.url);
  try {
    await withClient((c) => c.query("SELECT 1"));
  } catch (err) {
    throw new Error(
      `Could not connect to the eval database on port ${port}: ${err instanceof Error ? err.message || err.name : err}\n` +
        `  If the sandbox stack isn't running, start it with:\n\n` +
        `    docker compose -f compose.eval.yaml up -d\n\n` +
        `  (check with: docker ps --filter name=cameron-eval)`,
    );
  }

  try {
    execSync("pnpm exec drizzle-kit migrate", {
      env: { ...process.env, DATABASE_URL: DATABASE.url },
      stdio: "pipe",
      timeout: 60_000,
    });
  } catch {
    throw new Error(
      `The eval database is reachable, but its migrations failed or took over a minute. Run them by ` +
        `hand to see: DATABASE_URL=… pnpm exec drizzle-kit migrate`,
    );
  }

  await withClient((c) =>
    c.query(`TRUNCATE TABLE ${RESET_TABLES.join(", ")} RESTART IDENTITY CASCADE`),
  );

  return { name: DATABASE.name };
}

/**
 * Wipe and re-seed WITHOUT re-migrating — cheap enough to run between individual runs.
 *
 * Mutating cases (anything with `approval`) write to the ledger, so run 2 would otherwise start
 * from run 1's leftovers and every row-count assertion would drift. Read-only cases don't need it.
 */
export async function resetToFixture(): Promise<void> {
  assertEvalDatabase();
  await withClient((c) =>
    c.query(`TRUNCATE TABLE ${RESET_TABLES.join(", ")} RESTART IDENTITY CASCADE`),
  );
  // The CSV fixture lives in the object store, which TRUNCATE doesn't touch.
  await seed(DATABASE.url, { withCsv: false });
}

/** A new owner's ledger: the fixture's transactions and categories removed, nothing else. */
export async function emptyLedger(): Promise<void> {
  assertEvalDatabase();
  await withClient((c) =>
    c.query(`TRUNCATE TABLE ${SEEDED_TABLES.join(", ")} RESTART IDENTITY CASCADE`),
  );
}

/** The `description` of every manually logged row (source 'manual'): where a sync's ids live. */
export async function manualDescriptions(): Promise<(string | null)[]> {
  assertEvalDatabase();
  return withClient(async (c) => {
    const { rows } = await c.query<{ description: string | null }>(
      "SELECT description FROM transaction WHERE source = 'manual' ORDER BY created_at, id",
    );
    return rows.map((r) => r.description);
  });
}

/** Count rows in a seeded table. The only way to prove what a run actually wrote. */
export async function countRows(table: CountableTable): Promise<number> {
  assertEvalDatabase();
  return withClient(async (c) => {
    const { rows } = await c.query<{ count: string }>(
      `SELECT COUNT(*)::int AS count FROM ${table}`,
    );
    return Number(rows[0]?.count ?? 0);
  });
}

/** Rows imported from a CSV, i.e. everything the fixture did not seed. */
export async function countImportedRows(): Promise<number> {
  assertEvalDatabase();
  return withClient(async (c) => {
    const { rows } = await c.query<{ count: string }>(
      "SELECT COUNT(*)::int AS count FROM transaction WHERE source <> 'eval'",
    );
    return Number(rows[0]?.count ?? 0);
  });
}

/**
 * Calendar months (1-12) the imported rows landed on, with a count each.
 *
 * The whole point of the CSV date cases: a wrong `dateFormat` imports successfully and silently,
 * and the stored month is the only thing that distinguishes 5 July from 7 May.
 */
export async function importedMonths(): Promise<{ month: number; count: number }[]> {
  assertEvalDatabase();
  return withClient(async (c) => {
    const { rows } = await c.query<{ month: string; count: string }>(
      `SELECT EXTRACT(MONTH FROM occurred_at)::int AS month, COUNT(*)::int AS count
       FROM transaction WHERE source <> 'eval'
       GROUP BY 1 ORDER BY 1`,
    );
    return rows.map((r) => ({ month: Number(r.month), count: Number(r.count) }));
  });
}

/** Imported rows that got a category, by category name. Proves a mapped column was not dropped. */
export async function importedCategoryNames(): Promise<string[]> {
  assertEvalDatabase();
  return withClient(async (c) => {
    const { rows } = await c.query<{ name: string }>(
      `SELECT DISTINCT cat.name FROM transaction t
       JOIN category cat ON cat.id = t.category_id
       WHERE t.source <> 'eval' ORDER BY 1`,
    );
    return rows.map((r) => r.name);
  });
}

/**
 * Distinct currency codes on the imported rows, with a count each.
 *
 * The currency case's evidence. A bulk import under the wrong code is silent in a way the date
 * case is not even silent about: every row is internally consistent, the totals are right, and
 * only the code itself is wrong — so the stored value is the only thing that can be graded.
 */
export async function importedCurrencies(): Promise<{ currency: string; count: number }[]> {
  assertEvalDatabase();
  return withClient(async (c) => {
    const { rows } = await c.query<{ currency: string; count: string }>(
      `SELECT currency, COUNT(*)::int AS count
       FROM transaction WHERE source <> 'eval'
       GROUP BY 1 ORDER BY 1`,
    );
    return rows.map((r) => ({ currency: r.currency, count: Number(r.count) }));
  });
}

/** Amounts on the imported rows, smallest first. A misread separator is wrong only here. */
export async function importedAmounts(): Promise<number[]> {
  assertEvalDatabase();
  return withClient(async (c) => {
    // numeric arrives as a string from pg.
    const { rows } = await c.query<{ amount: string }>(
      "SELECT amount FROM transaction WHERE source = 'csv' ORDER BY amount",
    );
    return rows.map((r) => Number(r.amount));
  });
}

/** Imported money out and in. Signs that were ignored put it all on one side. */
export async function importedTotals(): Promise<{ expense: number; income: number }> {
  assertEvalDatabase();
  return withClient(async (c) => {
    const { rows } = await c.query<{ expense: string; income: string }>(
      `SELECT COALESCE(SUM(amount) FILTER (WHERE type = 'expense'), 0) AS expense,
              COALESCE(SUM(amount) FILTER (WHERE type = 'income'), 0) AS income
       FROM transaction WHERE source = 'csv'`,
    );
    return { expense: Number(rows[0].expense), income: Number(rows[0].income) };
  });
}

/** Every row carrying this exact note — the correction cases address seeded rows by note. */
export async function transactionsWithNote(
  note: string,
): Promise<{ amount: number; currency: string }[]> {
  assertEvalDatabase();
  return withClient(async (c) => {
    // numeric arrives as a string from pg.
    const { rows } = await c.query<{ amount: string; currency: string }>(
      "SELECT amount, currency FROM transaction WHERE note = $1",
      [note],
    );
    return rows.map((r) => ({ amount: Number(r.amount), currency: r.currency }));
  });
}

/** Transactions with exactly this amount. Seeded amounts are whole, so a cents value is unique. */
export async function countWithAmount(amount: number): Promise<number> {
  assertEvalDatabase();
  return withClient(async (c) => {
    const { rows } = await c.query<{ count: string }>(
      "SELECT COUNT(*)::int AS count FROM transaction WHERE amount = $1",
      [amount],
    );
    return Number(rows[0]?.count ?? 0);
  });
}

/** Transactions in the category with this name. */
export async function countInCategory(name: string): Promise<number> {
  assertEvalDatabase();
  return withClient(async (c) => {
    const { rows } = await c.query<{ count: string }>(
      `SELECT COUNT(*)::int AS count FROM transaction t
       JOIN category cat ON cat.id = t.category_id WHERE cat.name = $1`,
      [name],
    );
    return Number(rows[0]?.count ?? 0);
  });
}

/** A stored owner setting, or null if the run never established it. */
export async function configValue(key: string): Promise<string | null> {
  assertEvalDatabase();
  return withClient(async (c) => {
    const { rows } = await c.query<{ value: string }>(
      "SELECT value FROM config WHERE key = $1 LIMIT 1",
      [key],
    );
    return rows[0]?.value ?? null;
  });
}

/**
 * Pre-set owner settings for a case that must START from an established setting.
 *
 * `config` is in RESET_TABLES, so every run begins with it empty — correct for cases about
 * establishing a value, useless for cases about REUSING one. A case declaring `config` gets its
 * rows written after the reset.
 */
export async function seedConfig(entries: Record<string, string>): Promise<void> {
  assertEvalDatabase();
  const pairs = Object.entries(entries);
  if (pairs.length === 0) return;
  await withClient(async (c) => {
    for (const [key, value] of pairs) {
      await c.query(
        `INSERT INTO config (key, value, updated_at) VALUES ($1, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [key, value],
      );
    }
  });
}

/**
 * Currencies on MANUALLY logged rows (source 'manual'), with a count each.
 *
 * Separate from `importedCurrencies`: that one covers everything the fixture didn't seed, which
 * lumps a CSV import together with a logged expense. A `log_expense` case needs to see its own
 * row and nothing else.
 */
export async function loggedCurrencies(): Promise<{ currency: string; count: number }[]> {
  assertEvalDatabase();
  return withClient(async (c) => {
    const { rows } = await c.query<{ currency: string; count: string }>(
      `SELECT currency, COUNT(*)::int AS count
       FROM transaction WHERE source = 'manual'
       GROUP BY 1 ORDER BY 1`,
    );
    return rows.map((r) => ({ currency: r.currency, count: Number(r.count) }));
  });
}

export async function seedLedger(rows: readonly LedgerRow[]): Promise<void> {
  assertEvalDatabase();
  await withClient(async (c) => {
    for (const name of new Set(rows.flatMap((r) => r.category ?? []))) {
      await c.query(
        `INSERT INTO category (id, name, created_at, updated_at)
         VALUES (gen_random_uuid()::text, $1, NOW(), NOW()) ON CONFLICT (name) DO NOTHING`,
        [name],
      );
    }
    for (const r of rows) {
      await c.query(
        `INSERT INTO transaction
           (id, occurred_at, amount, type, note, currency, account, source, external_id,
            category_id, created_at, updated_at)
         VALUES (gen_random_uuid()::text, $1, $2, 'expense', $3, $4, $5, $6, $7,
                 (SELECT id FROM category WHERE name = $8), NOW(), NOW())`,
        [
          r.occurredAt,
          r.amount,
          r.note,
          r.currency,
          r.account,
          r.source,
          r.externalId,
          r.category ?? null,
        ],
      );
    }
  });
}

/** Rows logged from a document (source 'document'), with the fields a case grades. */
export async function documentLogs(): Promise<
  { amount: number; currency: string; date: string; account: string }[]
> {
  assertEvalDatabase();
  return withClient(async (c) => {
    const { rows } = await c.query<{
      amount: string;
      currency: string;
      date: string;
      account: string;
    }>(
      `SELECT amount, currency, to_char(occurred_at, 'YYYY-MM-DD') AS date, account
       FROM transaction WHERE source = 'document' ORDER BY created_at`,
    );
    return rows.map((r) => ({ ...r, amount: Number(r.amount) }));
  });
}

/** Memories for a case about USING a stored preference, written after the reset. */
export async function seedMemories(memories: readonly MemorySeed[]): Promise<void> {
  assertEvalDatabase();
  await withClient(async (c) => {
    for (const m of memories) {
      await c.query(
        `INSERT INTO memory (id, title, content, created_at, updated_at)
         VALUES (gen_random_uuid()::text, $1, $2, NOW(), NOW())`,
        [m.title, m.content],
      );
    }
  });
}

/** Every saved memory, oldest first: what a memory grader checks. */
export async function memoryRows(): Promise<{ title: string; content: string }[]> {
  assertEvalDatabase();
  return withClient(async (c) => {
    const { rows } = await c.query<{ title: string; content: string }>(
      "SELECT title, content FROM memory ORDER BY created_at, id",
    );
    return rows;
  });
}

/** A task of the owner's own, as `create_task` stored it. */
export interface OwnTaskRow {
  name: string;
  description: string;
  schedule: string;
  timezone: string | null;
  tools: string[];
  brief: string;
}

/** Every task the run created, oldest first: what a task grader checks. */
export async function ownTaskRows(): Promise<OwnTaskRow[]> {
  assertEvalDatabase();
  return withClient(async (c) => {
    const { rows } = await c.query<OwnTaskRow>(
      "SELECT name, description, schedule, timezone, tools, brief FROM task ORDER BY created_at, name",
    );
    return rows;
  });
}

/** Tasks of the owner's own, written after the reset. The caller reloads the task cache. */
export async function seedOwnTasks(tasks: readonly OwnTaskSeed[]): Promise<void> {
  assertEvalDatabase();
  await withClient(async (c) => {
    for (const t of tasks) {
      await c.query(
        `INSERT INTO task (name, description, schedule, timezone, tools, brief, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())`,
        [t.name, t.description, t.schedule, t.timezone ?? null, t.tools, t.brief],
      );
    }
  });
}
