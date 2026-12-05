// The restore drill: restores a backup into a SCRATCH stack (the default) or the dev stack, then
// checks it: every table's row count against the dump, every file's bytes against the backup.
// It never restores into production; docs/DEPLOYING.md has the steps for that, run by hand.
//
//   pnpm backup:restore backups/production-20261205-102030              # scratch, removed after
//   pnpm backup:restore backups/production-20261205-102030 --keep       # scratch, left running
//   pnpm backup:restore backups/dev-20261205-102030 --into dev          # REPLACES the dev data
//   (a production backup goes into dev only with --allow-production-data)
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  STACKS,
  compareCounts,
  compareFiles,
  docker,
  inspectContainer,
  listFiles,
  mcHost,
  parseArgs,
  readComposeImages,
  requireLocalImage,
  restoreRefusal,
  sha256File,
  userArgs,
} from "./lib.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(what, check, seconds = 60) {
  for (let i = 0; i < seconds; i++) {
    try {
      await check();
      return;
    } catch {
      await sleep(1000);
    }
  }
  throw new Error(`${what} did not become ready within ${seconds} s.`);
}

/** Checks the backup against its own manifest before restoring anything. */
async function verifyBackup(dir, manifest) {
  const problems = [];
  if ((await sha256File(join(dir, manifest.database.file))) !== manifest.database.sha256) {
    problems.push(`${manifest.database.file}: contents differ from the manifest`);
  }
  const files = await listFiles(join(dir, manifest.files.dir));
  problems.push(...compareFiles(manifest.files.objects, files));
  if (problems.length > 0)
    throw new Error(`The backup itself is damaged:\n  ${problems.join("\n  ")}`);
}

async function startScratch(images, manifest) {
  const id = `cameron-restore-${randomBytes(3).toString("hex")}`;
  const target = {
    id,
    network: id,
    db: `${id}-db`,
    minio: `${id}-minio`,
    dbUser: manifest.database.user,
    dbName: manifest.database.name,
    minioUser: "restore",
    minioPassword: randomBytes(16).toString("hex"),
  };
  console.log(
    `Starting a scratch stack (${target.db}, ${target.minio}): no ports, no volumes kept.`,
  );
  await docker(["network", "create", target.network]);
  // No published port and no named volume: it is reachable only through docker exec and leaves
  // nothing behind once removed.
  await docker(
    [
      "run",
      "-d",
      "--pull",
      "never",
      "--name",
      target.db,
      "--network",
      target.network,
      "-e",
      `POSTGRES_USER=${target.dbUser}`,
      "-e",
      `POSTGRES_DB=${target.dbName}`,
      "-e",
      "POSTGRES_PASSWORD",
      images.postgres,
    ],
    { env: { POSTGRES_PASSWORD: randomBytes(16).toString("hex") } },
  );
  await docker(
    [
      "run",
      "-d",
      "--pull",
      "never",
      "--name",
      target.minio,
      "--network",
      target.network,
      "-e",
      "MINIO_ROOT_USER",
      "-e",
      "MINIO_ROOT_PASSWORD",
      images.minio,
      "server",
      "/data",
    ],
    { env: { MINIO_ROOT_USER: target.minioUser, MINIO_ROOT_PASSWORD: target.minioPassword } },
  );
  // Over TCP: the image's first-boot server listens on the socket only, then restarts.
  await waitFor("Scratch Postgres", () =>
    docker([
      "exec",
      target.db,
      "pg_isready",
      "-h",
      "127.0.0.1",
      "-U",
      target.dbUser,
      "-d",
      target.dbName,
    ]),
  );
  await waitFor("Scratch MinIO", () => docker(["exec", target.minio, "mc", "ready", "local"]));
  return target;
}

async function devTarget() {
  const stack = STACKS.dev;
  const db = await inspectContainer(stack.db);
  const minio = await inspectContainer(stack.minio);
  console.log(
    `Restoring into the dev stack (${stack.db}, ${stack.minio}): its database is REPLACED.`,
  );
  return {
    network: minio.networks[0],
    db: stack.db,
    minio: stack.minio,
    dbUser: db.env.POSTGRES_USER ?? "postgres",
    dbName: db.env.POSTGRES_DB ?? db.env.POSTGRES_USER ?? "postgres",
    minioUser: minio.env.MINIO_ROOT_USER,
    minioPassword: minio.env.MINIO_ROOT_PASSWORD,
  };
}

function psql(target, args, options) {
  return docker(
    [
      "exec",
      ...(options?.input ? ["-i"] : []),
      target.db,
      "psql",
      "-U",
      target.dbUser,
      "-d",
      target.dbName,
      "-v",
      "ON_ERROR_STOP=1",
      ...args,
    ],
    options,
  );
}

function mc(images, target, args, mounts = []) {
  return docker(
    [
      "run",
      "--rm",
      "--pull",
      "never",
      "--network",
      target.network,
      ...userArgs(),
      "-e",
      "MC_HOST_dst",
      "-e",
      "MC_CONFIG_DIR=/tmp/.mc",
      ...mounts.flatMap((m) => ["--mount", m]),
      "--entrypoint",
      "mc",
      images.mc,
      ...args,
    ],
    { env: { MC_HOST_dst: mcHost(target.minio, target.minioUser, target.minioPassword) } },
  );
}

async function restoreDatabase(dir, manifest, target) {
  console.log(`  database ${manifest.database.name} → ${target.db}/${target.dbName} …`);
  // Roles live outside a database dump; run_sql's role must exist before its grants are restored.
  await psql(target, [
    "-c",
    "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cameron_analytics') " +
      "THEN CREATE ROLE cameron_analytics NOLOGIN; END IF; END $$;",
  ]);
  // One transaction: a dump that fails halfway leaves the target as it was.
  await psql(target, ["-q", "--single-transaction"], { input: join(dir, manifest.database.file) });

  const tables = Object.keys(manifest.database.tables);
  if (tables.length === 0) return [];
  const query = tables.map((t, i) => `SELECT ${i}, count(*) FROM ${t}`).join(" UNION ALL ");
  const out = await psql(target, ["-At", "-F", "\t", "-c", query]);
  const actual = {};
  for (const line of out.trim().split("\n").filter(Boolean)) {
    const [index, count] = line.split("\t");
    actual[tables[Number(index)]] = Number(count);
  }
  return compareCounts(manifest.database.tables, actual);
}

async function restoreFiles(dir, manifest, images, target) {
  const bucket = manifest.files.bucket;
  console.log(`  ${manifest.files.count} file(s) → ${target.minio}/${bucket} …`);
  await mc(images, target, ["mb", "--ignore-existing", `dst/${bucket}`]);
  await mc(images, target, ["anonymous", "set", "none", `dst/${bucket}`]);
  await mc(
    images,
    target,
    ["mirror", "--quiet", "--overwrite", "/in", `dst/${bucket}`],
    [`type=bind,src=${resolve(dir, manifest.files.dir)},dst=/in,readonly`],
  );
  // Read every file back out of the restored bucket and compare its bytes with the backup's.
  const check = await mkdtemp(join(tmpdir(), "cameron-restore-check-"));
  try {
    await mc(
      images,
      target,
      ["mirror", "--quiet", `dst/${bucket}`, "/out"],
      [`type=bind,src=${check},dst=/out`],
    );
    return compareFiles(manifest.files.objects, await listFiles(check));
  } finally {
    await rm(check, { recursive: true, force: true });
  }
}

async function removeScratch(target) {
  await docker(["rm", "-f", "-v", target.db, target.minio]).catch(() => {});
  await docker(["network", "rm", target.network]).catch(() => {});
}

async function main() {
  const { flags, positional } = parseArgs(process.argv.slice(2));
  const into = String(flags.into ?? "scratch");
  if (into !== "scratch" && into !== "dev") {
    throw new Error(
      `--into must be "scratch" or "dev". This script never restores into production: ` +
        "see docs/DEPLOYING.md (Restoring production) for the steps to run by hand.",
    );
  }
  if (!positional[0])
    throw new Error("Name the backup folder: pnpm backup:restore backups/<folder>");
  const dir = resolve(positional[0]);
  let manifest;
  try {
    manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"));
  } catch {
    throw new Error(`${dir} has no readable manifest.json: not a complete backup.`);
  }
  if (manifest.format !== 1) throw new Error(`Unknown backup format ${manifest.format}.`);
  const refusal = restoreRefusal(manifest, into, flags);
  if (refusal) throw new Error(refusal);

  console.log(`Checking the backup of the ${manifest.stack} stack from ${manifest.createdAt} …`);
  await verifyBackup(dir, manifest);

  const images = await readComposeImages();
  for (const image of [images.postgres, images.minio, images.mc]) await requireLocalImage(image);

  const target = into === "scratch" ? await startScratch(images, manifest) : await devTarget();
  let failed = true;
  try {
    const problems = [
      ...(await restoreDatabase(dir, manifest, target)),
      ...(await restoreFiles(dir, manifest, images, target)),
    ];
    if (problems.length > 0)
      throw new Error(`The restore does not match the backup:\n  ${problems.join("\n  ")}`);
    const tables = Object.keys(manifest.database.tables).length;
    console.log(
      `Restore drill passed: ${tables} tables with the dump's row counts, ` +
        `${manifest.files.count} file(s) read back byte for byte.`,
    );
    failed = false;
  } finally {
    if (target.id && !flags.keep) {
      await removeScratch(target);
      console.log("Scratch stack removed.");
    } else if (target.id) {
      console.log(
        `Scratch stack kept${failed ? " for inspection" : ""}: docker exec -it ${target.db} psql -U ${target.dbUser} -d ${target.dbName}\n` +
          `Remove it with:\n  docker rm -f -v ${target.db} ${target.minio}\n  docker network rm ${target.network}`,
      );
    }
  }
}

main().catch((error) => {
  console.error(`Restore failed: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
