// Backs up a Cameron stack's two stores, the database and the uploaded files, into one folder.
// Read-only on the stack: it stops nothing, writes nothing to it, and the app keeps running.
//
//   pnpm backup                 # the PRODUCTION stack (the default, and it says so)
//   pnpm backup --stack dev     # the dev stack
//
// See docs/DEPLOYING.md (Backups).
import { chmod, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  PRIVATE_DIR,
  REPO_ROOT,
  STACKS,
  archiveVolume,
  countDumpRows,
  dataVolume,
  databaseFromUrl,
  docker,
  envFlags,
  formatBytes,
  inspectContainer,
  parseArgs,
  readComposeImages,
  readObjects,
  requireLocalImage,
  sha256File,
  stamp,
} from "./lib.mjs";

async function main() {
  const { flags } = parseArgs(process.argv.slice(2));
  const stackName = flags.stack === undefined ? "production" : String(flags.stack);
  const stack = STACKS[stackName];
  if (!stack) throw new Error(`--stack must be "production" or "dev", not "${stackName}".`);
  const bucket = String(flags.bucket ?? process.env.S3_BUCKET_NAME ?? "uploads");

  console.log(
    `Backing up the ${stack.label} stack (${stack.db}, ${stack.store}).` +
      (stackName === "production" ? " Use --stack dev for the dev stack." : ""),
  );

  const images = await readComposeImages();
  await requireLocalImage(images.rclone);
  await requireLocalImage(images.tar);
  const db = await inspectContainer(stack.db);
  const store = await inspectContainer(stack.store);
  // A Postgres container carries POSTGRES_PASSWORD. Without it, db-prod is a proxy to an external
  // database (compose.cloudsql.yaml), and the app's own DATABASE_URL says how to connect.
  const external = db.env.POSTGRES_PASSWORD === undefined;
  let conn;
  if (external) {
    if (!stack.app) throw new Error(`${stack.db} is not a Postgres container.`);
    conn = databaseFromUrl((await inspectContainer(stack.app)).env.DATABASE_URL ?? "");
    await requireLocalImage(images.postgres);
  }
  const dbUser = external ? conn.user : (db.env.POSTGRES_USER ?? "postgres");
  const dbName = external ? conn.name : (db.env.POSTGRES_DB ?? dbUser);
  const network = store.networks[0];
  if (!network) throw new Error(`${stack.store} is on no network.`);
  const volume = dataVolume(store.mounts);

  const createdAt = new Date();
  const dir = join(
    flags.out ? String(flags.out) : join(REPO_ROOT, "backups"),
    `${stackName}-${stamp(createdAt)}`,
  );
  await mkdir(dir, { recursive: true, mode: PRIVATE_DIR });

  try {
    // 1. The database: pg_dump inside its own container (no client needed on the host), streamed
    //    to a file byte for byte. A plain SQL dump, restorable with psql. An external database is
    //    dumped by the pinned postgres image through the proxy, without owners: a managed service
    //    owns some objects with its own admin role, which doesn't exist where it is restored.
    //    Grants stay: run_sql's read-only role depends on them.
    console.log(`  database ${dbName} …`);
    const dumpFile = join(dir, "database.sql");
    const env = external ? { PGPASSWORD: conn.password } : undefined;
    const pg = (args, options = {}) =>
      external
        ? docker(
            [
              "run",
              "--rm",
              "--pull",
              "never",
              "--network",
              db.networks[0],
              ...envFlags(env),
              images.postgres,
              ...args,
            ],
            { env, ...options },
          )
        : docker(["exec", stack.db, ...args], options);
    const pgDump = (await pg(["pg_dump", "--version"])).trim();
    await pg(
      [
        "pg_dump",
        ...(external ? ["-h", conn.host, "-p", conn.port, "--no-owner"] : []),
        "-U",
        dbUser,
        "-d",
        dbName,
        "--clean",
        "--if-exists",
      ],
      { stdoutFile: dumpFile },
    );
    const tables = await countDumpRows(dumpFile);

    // 2. The files: the gateway's data volume, mounted read-only into the pinned GNU tar, written
    //    as one archive that keeps the extended attributes holding each object's content type and
    //    download filename. The manifest lists every object as the store serves it (read through
    //    the S3 API with the pinned rclone), BEFORE the archive is made: an object uploaded in
    //    between is in the archive but not the manifest, which the restore drill tolerates.
    console.log(`  files in bucket ${bucket} …`);
    const objects = await readObjects({
      images,
      network,
      host: stack.store,
      user: store.env.ROOT_ACCESS_KEY_ID,
      password: store.env.ROOT_SECRET_ACCESS_KEY,
      bucket,
    });
    await archiveVolume({ images, volume, outDir: dir });
    const archive = join(dir, "files.tar");
    await chmod(archive, 0o600);

    const dumpBytes = (await stat(dumpFile)).size;
    const fileBytes = objects.reduce((sum, o) => sum + o.bytes, 0);
    const archiveBytes = (await stat(archive)).size;
    const manifest = {
      format: 2,
      stack: stackName,
      createdAt: createdAt.toISOString(),
      database: {
        container: stack.db,
        name: dbName,
        user: dbUser,
        file: "database.sql",
        bytes: dumpBytes,
        sha256: await sha256File(dumpFile),
        pgDump,
        tables,
      },
      files: {
        container: stack.store,
        bucket,
        archive: "files.tar",
        archiveBytes,
        archiveSha256: await sha256File(archive),
        count: objects.length,
        bytes: fileBytes,
        objects,
      },
    };
    await writeFile(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", {
      mode: 0o600,
    });

    const rows = Object.values(tables).reduce((a, b) => a + b, 0);
    console.log(`Backed up the ${stack.label} stack to ${dir}`);
    console.log(
      `  database: ${formatBytes(dumpBytes)}, ${Object.keys(tables).length} tables, ${rows} rows`,
    );
    console.log(
      `  files:    ${objects.length} file(s), ${formatBytes(fileBytes)} (archive ${formatBytes(archiveBytes)})`,
    );
    console.log(
      "It holds your financial records in the clear: keep it private, copy it off this machine encrypted.",
    );
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

main().catch((error) => {
  console.error(`Backup failed, nothing kept: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
