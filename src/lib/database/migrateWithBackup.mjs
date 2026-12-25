// The production `migrate` service: dumps the database when migrations are pending, then
// migrates. A failed dump stops it. See docs/DEPLOYING.md ("Backup before migrating").
import { spawnSync } from "node:child_process";
import { readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Journal entries drizzle-kit would apply: those newer than the last applied one, which is how
 * drizzle's migrator decides. `lastAppliedAt` is null when nothing was ever applied.
 * @param {{ entries: { tag: string, when: number }[] }} journal
 * @param {number | null} lastAppliedAt
 * @returns {string[]} the pending tags
 */
export function pendingMigrations(journal, lastAppliedAt) {
  return journal.entries
    .filter((entry) => lastAppliedAt === null || entry.when > lastAppliedAt)
    .map((entry) => entry.tag);
}

/** @param {Date} now */
export function backupFileName(now) {
  return `cameron-premigrate-${now.toISOString().replace(/[:.]/g, "-")}.sql`;
}

/** Undefined table / schema: drizzle has never migrated this database. */
const NEVER_MIGRATED = new Set(["42P01", "3F000"]);

/** @param {import("pg").Client} client */
async function readState(client) {
  let lastAppliedAt = null;
  try {
    const { rows } = await client.query(
      "select max(created_at)::text as last from drizzle.__drizzle_migrations",
    );
    lastAppliedAt = rows[0]?.last == null ? null : Number(rows[0].last);
  } catch (error) {
    if (!NEVER_MIGRATED.has(/** @type {{ code?: string }} */ (error).code)) throw error;
  }
  const { rows } = await client.query(
    "select count(*)::int as n from information_schema.tables where table_schema = 'public'",
  );
  return { lastAppliedAt, hasTables: rows[0].n > 0 };
}

function dump(databaseUrl, dir) {
  const file = join(dir, backupFileName(new Date()));
  const partial = `${file}.partial`;
  process.umask(0o077);
  const result = spawnSync(
    "pg_dump",
    ["--dbname", databaseUrl, "--clean", "--if-exists", "--file", partial],
    { stdio: "inherit" },
  );
  if (result.status !== 0 || statSync(partial, { throwIfNoEntry: false })?.size === 0) {
    rmSync(partial, { force: true });
    throw new Error(`pg_dump failed (${result.error?.message ?? `exit ${result.status}`}).`);
  }
  renameSync(partial, file);
  return file;
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  const backupDir = process.env.BACKUP_DIR ?? "/backups";
  if (!databaseUrl) throw new Error("DATABASE_URL is not set.");

  const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  let state;
  try {
    state = await readState(client);
  } finally {
    await client.end();
  }

  const pending = pendingMigrations(journal, state.lastAppliedAt);
  if (pending.length === 0) {
    console.log("[migrate] No pending migrations: no backup taken.");
  } else if (!state.hasTables) {
    console.log(`[migrate] Empty database: applying ${pending.length} migration(s), no backup.`);
  } else {
    console.log(`[migrate] ${pending.length} pending: ${pending.join(", ")}. Backing up first.`);
    console.log(`[migrate] Backup written: ${dump(databaseUrl, backupDir)}`);
  }

  // Run directly, not through pnpm: corepack would download it first, at every start.
  const migrate = spawnSync(process.execPath, ["node_modules/drizzle-kit/bin.cjs", "migrate"], {
    stdio: "inherit",
  });
  process.exit(migrate.status ?? 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(`[migrate] Stopped before migrating: ${error.message}`);
    process.exit(1);
  });
}
