// The restore drill: restores a backup into a SCRATCH stack (the default) or the dev stack, then
// checks it: every table's row count against the dump, every object's bytes, content type and
// content disposition against the manifest (a byte-only check misses lost metadata).
// It never restores into production; docs/DEPLOYING.md has the steps for that, run by hand.
//
//   pnpm backup:restore backups/production-20261205-102030              # scratch, removed after
//   pnpm backup:restore backups/production-20261205-102030 --keep       # scratch, left running
//   pnpm backup:restore backups/dev-20261205-102030 --into dev          # REPLACES the dev data
//   (a production backup goes into dev only with --allow-production-data)
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  GATEWAY_PORT,
  STACKS,
  compareCounts,
  compareObjects,
  dataVolume,
  docker,
  extractIntoVolume,
  inspectContainer,
  parseArgs,
  readComposeImages,
  readObjects,
  requireLocalImage,
  restoreRefusal,
  sha256File,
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
  if ((await sha256File(join(dir, manifest.files.archive))) !== manifest.files.archiveSha256) {
    problems.push(`${manifest.files.archive}: contents differ from the manifest`);
  }
  if (problems.length > 0)
    throw new Error(`The backup itself is damaged:\n  ${problems.join("\n  ")}`);
}

async function startScratch(images, manifest) {
  const id = `cameron-restore-${randomBytes(3).toString("hex")}`;
  const target = {
    id,
    network: id,
    db: `${id}-db`,
    store: `${id}-store`,
    volume: `${id}-files`,
    dbUser: manifest.database.user,
    dbName: manifest.database.name,
    storeUser: "restore",
    storePassword: randomBytes(16).toString("hex"),
  };
  console.log(`Starting a scratch stack (${target.db}, ${target.store}): no ports, nothing kept.`);
  await docker(["network", "create", target.network]);
  await docker(["volume", "create", target.volume]);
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
  return target;
}

/** Starts a gateway on a volume that already holds the restored files. */
async function startGateway(images, target) {
  await docker(
    [
      "run",
      "-d",
      "--pull",
      "never",
      "--name",
      target.store,
      "--network",
      target.network,
      "--mount",
      `type=volume,src=${target.volume},dst=/data`,
      "-e",
      "ROOT_ACCESS_KEY_ID",
      "-e",
      "ROOT_SECRET_ACCESS_KEY",
      "-e",
      "VGW_HEALTH=/health",
      images.versitygw,
      "posix",
      "/data",
    ],
    { env: { ROOT_ACCESS_KEY_ID: target.storeUser, ROOT_SECRET_ACCESS_KEY: target.storePassword } },
  );
  await waitFor("The scratch object store", () => gatewayReady(target.store));
}

const gatewayReady = (container) =>
  docker([
    "exec",
    container,
    "wget",
    "-q",
    "-O",
    "/dev/null",
    `http://127.0.0.1:${GATEWAY_PORT}/health`,
  ]);

async function devTarget() {
  const stack = STACKS.dev;
  const db = await inspectContainer(stack.db);
  const store = await inspectContainer(stack.store);
  console.log(
    `Restoring into the dev stack (${stack.db}, ${stack.store}): its database and files are REPLACED.`,
  );
  return {
    network: store.networks[0],
    db: stack.db,
    store: stack.store,
    volume: dataVolume(store.mounts),
    isDev: true,
    dbUser: db.env.POSTGRES_USER ?? "postgres",
    dbName: db.env.POSTGRES_DB ?? db.env.POSTGRES_USER ?? "postgres",
    storeUser: store.env.ROOT_ACCESS_KEY_ID,
    storePassword: store.env.ROOT_SECRET_ACCESS_KEY,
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
  console.log(`  ${manifest.files.count} object(s) → ${target.store}/${bucket} …`);
  // The files are the gateway's directory: extract the archive over a volume the gateway isn't
  // using (the dev gateway is stopped for it), then start the gateway on it.
  if (target.isDev) await docker(["stop", target.store]);
  await extractIntoVolume({ images, volume: target.volume, archiveDir: dir });
  if (target.isDev) {
    await docker(["start", target.store]);
    await waitFor("The dev object store", () => gatewayReady(target.store));
  } else {
    await startGateway(images, target);
  }
  // Read every object back through the S3 API: bytes, content type and content disposition.
  const restored = await readObjects({
    images,
    network: target.network,
    host: target.store,
    user: target.storeUser,
    password: target.storePassword,
    bucket,
  });
  return compareObjects(manifest.files.objects, restored);
}

async function removeScratch(target) {
  await docker(["rm", "-f", "-v", target.db, target.store]).catch(() => {});
  await docker(["volume", "rm", "-f", target.volume]).catch(() => {});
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
  if (manifest.format === 1) {
    throw new Error(
      "This backup was made by the MinIO version (format 1). Restore it with the Cameron release " +
        "that made it, or see docs/DEPLOYING.md (Upgrading) to move its files into VersityGW.",
    );
  }
  if (manifest.format !== 2) throw new Error(`Unknown backup format ${manifest.format}.`);
  const refusal = restoreRefusal(manifest, into, flags);
  if (refusal) throw new Error(refusal);

  console.log(`Checking the backup of the ${manifest.stack} stack from ${manifest.createdAt} …`);
  await verifyBackup(dir, manifest);

  const images = await readComposeImages();
  for (const image of [images.postgres, images.versitygw, images.rclone, images.tar])
    await requireLocalImage(image);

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
        `${manifest.files.count} object(s) read back with the same bytes, content type and download filename.`,
    );
    failed = false;
  } finally {
    if (target.id && !flags.keep) {
      await removeScratch(target);
      console.log("Scratch stack removed.");
    } else if (target.id) {
      console.log(
        `Scratch stack kept${failed ? " for inspection" : ""}: docker exec -it ${target.db} psql -U ${target.dbUser} -d ${target.dbName}\n` +
          `Remove it with:\n  docker rm -f -v ${target.db} ${target.store}\n  docker volume rm ${target.volume}\n  docker network rm ${target.network}`,
      );
    }
  }
}

main().catch((error) => {
  console.error(`Restore failed: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
