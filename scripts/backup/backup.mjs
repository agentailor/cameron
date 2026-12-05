// Backs up a Cameron stack's two stores, the database and the uploaded files, into one folder.
// Read-only on the stack: it stops nothing, writes nothing to it, and the app keeps running.
//
//   pnpm backup                 # the PRODUCTION stack (the default, and it says so)
//   pnpm backup --stack dev     # the dev stack
//
// See docs/DEPLOYING.md (Backups).
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  PRIVATE_DIR,
  REPO_ROOT,
  STACKS,
  countDumpRows,
  docker,
  formatBytes,
  inspectContainer,
  listFiles,
  mcHost,
  parseArgs,
  readComposeImages,
  requireLocalImage,
  sha256File,
  stamp,
  userArgs,
} from "./lib.mjs";

async function main() {
  const { flags } = parseArgs(process.argv.slice(2));
  const stackName = flags.stack === undefined ? "production" : String(flags.stack);
  const stack = STACKS[stackName];
  if (!stack) throw new Error(`--stack must be "production" or "dev", not "${stackName}".`);
  const bucket = String(flags.bucket ?? process.env.S3_BUCKET_NAME ?? "uploads");

  console.log(
    `Backing up the ${stack.label} stack (${stack.db}, ${stack.minio}).` +
      (stackName === "production" ? " Use --stack dev for the dev stack." : ""),
  );

  const images = await readComposeImages();
  await requireLocalImage(images.mc);
  const db = await inspectContainer(stack.db);
  const minio = await inspectContainer(stack.minio);
  const dbUser = db.env.POSTGRES_USER ?? "postgres";
  const dbName = db.env.POSTGRES_DB ?? dbUser;
  const network = minio.networks[0];
  if (!network) throw new Error(`${stack.minio} is on no network.`);

  const createdAt = new Date();
  const dir = join(
    flags.out ? String(flags.out) : join(REPO_ROOT, "backups"),
    `${stackName}-${stamp(createdAt)}`,
  );
  const filesDir = join(dir, "files");
  await mkdir(filesDir, { recursive: true, mode: PRIVATE_DIR });

  try {
    // 1. The database: pg_dump inside its own container (no client needed on the host), streamed
    //    to a file byte for byte. A plain SQL dump, restorable with psql.
    console.log(`  database ${dbName} …`);
    const dumpFile = join(dir, "database.sql");
    const pgDump = (await docker(["exec", stack.db, "pg_dump", "--version"])).trim();
    await docker(
      ["exec", stack.db, "pg_dump", "-U", dbUser, "-d", dbName, "--clean", "--if-exists"],
      {
        stdoutFile: dumpFile,
      },
    );
    const tables = await countDumpRows(dumpFile);

    // 2. The files: the pinned mc image, on the stack's network, copies the bucket out object by
    //    object. Credentials come from the MinIO container itself and travel in the environment.
    console.log(`  files in bucket ${bucket} …`);
    await docker(
      [
        "run",
        "--rm",
        "--pull",
        "never",
        "--network",
        network,
        ...userArgs(),
        "-e",
        "MC_HOST_src",
        "-e",
        "MC_CONFIG_DIR=/tmp/.mc",
        "--mount",
        `type=bind,src=${filesDir},dst=/out`,
        "--entrypoint",
        "mc",
        images.mc,
        "mirror",
        "--quiet",
        `src/${bucket}`,
        "/out",
      ],
      {
        env: {
          MC_HOST_src: mcHost(
            stack.minio,
            minio.env.MINIO_ROOT_USER,
            minio.env.MINIO_ROOT_PASSWORD,
          ),
        },
      },
    );
    const objects = await listFiles(filesDir);

    const dumpBytes = (await stat(dumpFile)).size;
    const fileBytes = objects.reduce((sum, o) => sum + o.bytes, 0);
    const manifest = {
      format: 1,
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
        container: stack.minio,
        bucket,
        dir: "files",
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
    console.log(`  files:    ${objects.length} file(s), ${formatBytes(fileBytes)}`);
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
