// Must be first: loads .env.local / .env before db.ts builds its pg pool.
import "@/lib/database/loadEnv";
import { ORPHAN_MIN_AGE_MS, deleteUnreferenced, findOrphans } from "@/lib/storage/fileCleanup";

/**
 * Finds uploaded files nothing references any more, and with `--delete` removes them.
 * Dry run by default. Only upload keys older than the minimum age are considered (24 hours, or
 * `--min-age-hours=N`), so an upload still waiting for its message is never touched; every file is
 * checked against the references again right before it is deleted.
 *
 *   pnpm files:orphans                       # list only
 *   pnpm files:orphans --delete              # delete them
 *
 * See docs/DEPLOYING.md (Files nothing references).
 */

function minAgeMs(args: string[]): number {
  const flag = args.find((a) => a.startsWith("--min-age-hours="));
  if (!flag) return ORPHAN_MIN_AGE_MS;
  const hours = Number(flag.split("=")[1]);
  if (!Number.isFinite(hours) || hours < 1) {
    throw new Error("--min-age-hours must be a number of hours, at least 1.");
  }
  return hours * 60 * 60 * 1000;
}

async function main() {
  const args = process.argv.slice(2);
  const remove = args.includes("--delete");
  const orphans = await findOrphans(minAgeMs(args));

  const bytes = orphans.reduce((sum, o) => sum + (o.size ?? 0), 0);
  for (const o of orphans) {
    console.log(`${o.key}\t${o.size ?? "?"} bytes\t${o.lastModified?.toISOString() ?? ""}`);
  }
  console.log(`${orphans.length} file(s) nothing references (${bytes} bytes).`);

  if (!remove) {
    if (orphans.length > 0)
      console.log("Dry run: nothing deleted. Run with --delete to remove them.");
    return;
  }
  const release = await deleteUnreferenced(orphans.map((o) => o.key));
  console.log(
    `Deleted ${release.deleted.length}; kept ${release.kept.length} referenced since the scan; ` +
      `failed ${release.failed.length}.`,
  );
  if (release.failed.length > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
