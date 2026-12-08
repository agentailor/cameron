// Shared by backup.mjs and restore.mjs. Plain Node, no dependencies: a backup must run from a
// clone with nothing installed. Everything here that doesn't call docker is pure and tested.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The two stacks of compose.yaml, by container name. Nothing else is ever addressed. */
export const STACKS = {
  production: {
    label: "PRODUCTION",
    db: "cameron-ai-db-prod",
    store: "cameron-ai-versitygw-prod",
    // Read only when the database is not a Postgres container of this stack (a managed database,
    // or a proxy to one): the app's DATABASE_URL then says where and as whom to connect.
    app: "cameron-ai-web",
  },
  dev: { label: "dev", db: "cameron-ai-db", store: "cameron-ai-versitygw" },
};

/** The port VersityGW listens on inside its container. */
export const GATEWAY_PORT = 7070;

/** Where the gateway keeps its objects: a plain directory, metadata in extended attributes. */
export const GATEWAY_DATA = "/data";

/**
 * GNU tar, keeping the user.* extended attributes that hold each object's content type and
 * download filename. `.vgwlocks` and `.sgwtmp` (locks and unfinished multipart parts) are left
 * out: the gateway recreates them.
 */
export const TAR_FLAGS = [
  "--xattrs",
  "--xattrs-include=user.*",
  "--format=posix",
  "--exclude=.vgwlocks",
  "--exclude=.sgwtmp",
];

/** `--name value`, `--name=value` and bare `--flag`; anything else is a positional. */
export function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    if (eq !== -1) flags[arg.slice(2, eq)] = arg.slice(eq + 1);
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith("--"))
      flags[arg.slice(2)] = argv[++i];
    else flags[arg.slice(2)] = true;
  }
  return { flags, positional };
}

/** The images compose.yaml already uses, read from it so a pin bump needs no edit here. */
export function composeImages(composeText) {
  const find = (prefix) => {
    const m = composeText.match(new RegExp(`^\\s*image:\\s*(${prefix}\\S*)\\s*$`, "m"));
    if (!m) throw new Error(`compose.yaml has no ${prefix} image.`);
    return m[1];
  };
  return {
    postgres: find("postgres:"),
    versitygw: find("versity/versitygw:"),
    rclone: find("rclone/rclone:"),
    tar: find("debian:"),
  };
}

export async function readComposeImages() {
  return composeImages(await readFile(join(REPO_ROOT, "compose.yaml"), "utf8"));
}

/** `2026-12-05T10:20:30.123Z` → `20261205-102030` (UTC). */
export function stamp(date) {
  return date.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
}

/** KEY=value pairs from `docker inspect`'s Config.Env. */
export function envFromInspect(list) {
  const env = {};
  for (const entry of list ?? []) {
    const eq = entry.indexOf("=");
    if (eq > 0) env[entry.slice(0, eq)] = entry.slice(eq + 1);
  }
  return env;
}

/**
 * rclone's configuration for one S3 remote named `SRC`, as environment values: no config file,
 * and the credentials never appear in a command line (pass the names with `-e NAME`).
 */
export function rcloneEnv(host, user, password, port = GATEWAY_PORT) {
  return {
    RCLONE_CONFIG_SRC_TYPE: "s3",
    RCLONE_CONFIG_SRC_PROVIDER: "Other",
    RCLONE_CONFIG_SRC_ENDPOINT: `http://${host}:${port}`,
    RCLONE_CONFIG_SRC_ACCESS_KEY_ID: user,
    RCLONE_CONFIG_SRC_SECRET_ACCESS_KEY: password,
  };
}

/**
 * Connection settings from a postgresql:// URL (the app's DATABASE_URL), for pg_dump run in the
 * pinned postgres image when the database is not a container of this stack. `sslmode` is kept
 * when libpq knows it (`no-verify` and `uselibpqcompat` are node-postgres only); a CA file named
 * in the URL is not: it is a path inside the app's container.
 */
const LIBPQ_SSLMODES = ["disable", "allow", "prefer", "require", "verify-ca", "verify-full"];

export function databaseFromUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error("The app's DATABASE_URL is not a valid URL.");
  }
  if (u.protocol !== "postgresql:" && u.protocol !== "postgres:") {
    throw new Error("The app's DATABASE_URL is not a postgresql:// URL.");
  }
  const name = decodeURIComponent(u.pathname.replace(/^\//, ""));
  if (!u.hostname || !u.username || !name) {
    throw new Error("The app's DATABASE_URL has no host, user or database name.");
  }
  const sslmode = u.searchParams.get("sslmode");
  return {
    host: u.hostname,
    port: u.port || "5432",
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    name,
    sslmode: LIBPQ_SSLMODES.includes(sslmode) ? sslmode : null,
  };
}

/** `-e NAME` for each variable: docker reads the value from its own environment. */
export function envFlags(env) {
  return Object.keys(env).flatMap((name) => ["-e", name]);
}

/**
 * Every object as the store serves it: key, size, content hash, content type and content
 * disposition (null when none). From `rclone lsjson --metadata` and `rclone hashsum sha256
 * --download` (hash lines are `<sha256>  <key>`). The metadata is what Cameron serves a file with
 * (`/api/files`), so a copy that loses it is a lost file even when the bytes survive.
 */
export function objectsFrom(lsjsonText, hashsumText) {
  const hashes = new Map();
  for (const line of hashsumText.split(/\r?\n/)) {
    const m = line.match(/^([0-9a-f]{64}) [ *](.+)$/);
    if (m) hashes.set(m[2], m[1]);
  }
  const listed = JSON.parse(lsjsonText || "[]").filter((e) => !e.IsDir);
  return listed
    .map((e) => {
      const sha256 = hashes.get(e.Path);
      if (!sha256) throw new Error(`No hash for ${e.Path}.`);
      return {
        key: e.Path,
        bytes: e.Size,
        sha256,
        contentType: e.Metadata?.["content-type"] ?? e.MimeType ?? null,
        contentDisposition: e.Metadata?.["content-disposition"] ?? null,
      };
    })
    .sort((x, y) => x.key.localeCompare(y.key));
}

/**
 * Rows per table in a plain-format pg_dump: the lines between `COPY <table> (...) FROM stdin;`
 * and `\.`. COPY's text format escapes newlines inside values, so one line is one row.
 */
export async function countDumpRows(file) {
  const tables = {};
  let current = null;
  const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of lines) {
    if (current === null) {
      const m =
        line.match(/^COPY (\S+) \(.*\) FROM stdin;$/) ?? line.match(/^COPY (\S+) FROM stdin;$/);
      if (m) {
        current = m[1];
        tables[current] = 0;
      }
    } else if (line === "\\.") {
      current = null;
    } else {
      tables[current] += 1;
    }
  }
  return tables;
}

export async function sha256File(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

/** What differs between two `{ name: count }` maps, as readable lines; empty means equal. */
export function compareCounts(expected, actual) {
  const problems = [];
  for (const [name, count] of Object.entries(expected)) {
    if (!(name in actual)) problems.push(`${name}: missing after restore (expected ${count} rows)`);
    else if (actual[name] !== count)
      problems.push(`${name}: ${actual[name]} rows, expected ${count}`);
  }
  return problems;
}

/**
 * Same for objects: each expected key must come back with the same bytes AND the same content
 * type and content disposition. A byte-only check passes a restore that turned every PDF into
 * text/plain, which is what a plain `cp -r` of the gateway's directory does.
 */
export function compareObjects(expected, actual) {
  const byKey = new Map(actual.map((f) => [f.key, f]));
  const problems = [];
  for (const file of expected) {
    const got = byKey.get(file.key);
    if (!got) {
      problems.push(`${file.key}: missing after restore`);
      continue;
    }
    if (got.sha256 !== file.sha256) problems.push(`${file.key}: contents differ`);
    if ((got.contentType ?? null) !== (file.contentType ?? null))
      problems.push(
        `${file.key}: content type is ${got.contentType}, expected ${file.contentType}`,
      );
    if ((got.contentDisposition ?? null) !== (file.contentDisposition ?? null))
      problems.push(
        `${file.key}: content disposition is ${got.contentDisposition}, expected ${file.contentDisposition}`,
      );
  }
  return problems;
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

/**
 * Runs `docker <args>`. Without a shell, so nothing is interpreted, and stdout can go straight
 * to a file byte for byte (a PowerShell `>` re-encodes it). Rejects with stderr on a non-zero exit.
 */
export function docker(args, { input, stdoutFile, env } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("docker", args, {
      env: env ? { ...process.env, ...env } : process.env,
      stdio: [input ? "pipe" : "ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let fileDone = Promise.resolve();
    if (stdoutFile) {
      const out = createWriteStream(stdoutFile, { mode: 0o600 });
      child.stdout.pipe(out);
      fileDone = new Promise((ok, fail) => {
        out.on("finish", ok);
        out.on("error", fail);
      });
    } else {
      child.stdout.on("data", (d) => (stdout += d));
    }
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (error) =>
      reject(error.code === "ENOENT" ? new Error("docker was not found on PATH.") : error),
    );
    if (input) {
      child.stdin.on("error", () => {}); // a failing command closes stdin early; its exit says why
      createReadStream(input).pipe(child.stdin);
    }
    child.on("close", async (code) => {
      await fileDone.catch(() => {});
      if (code === 0) resolvePromise(stdout);
      else
        reject(
          new Error(`docker ${args[0]} ${args[1] ?? ""} failed (exit ${code}): ${stderr.trim()}`),
        );
    });
  });
}

export async function inspectContainer(name) {
  let raw;
  try {
    raw = await docker(["inspect", "--type", "container", name]);
  } catch {
    throw new Error(`Container ${name} was not found. Is that stack running?`);
  }
  const [info] = JSON.parse(raw);
  if (!info.State?.Running) throw new Error(`Container ${name} is not running.`);
  return {
    env: envFromInspect(info.Config?.Env),
    networks: Object.keys(info.NetworkSettings?.Networks ?? {}),
    mounts: info.Mounts ?? [],
  };
}

/**
 * Makes sure an image is on this machine. They are the ones compose.yaml pins by digest, so a
 * pull (only when one is missing, e.g. the tar image, which `docker compose up` never fetches)
 * gets exactly the bytes the repository names.
 */
export async function requireLocalImage(image) {
  try {
    await docker(["image", "inspect", "--format", "{{.Id}}", image]);
  } catch {
    console.log(`  pulling ${image} (pinned by digest in compose.yaml) …`);
    await docker(["pull", "--quiet", image]);
  }
}

/** The named volume mounted at the gateway's data directory. */
export function dataVolume(mounts) {
  const m = mounts.find((x) => x.Destination === GATEWAY_DATA && x.Type === "volume" && x.Name);
  if (!m) throw new Error(`No named volume is mounted at ${GATEWAY_DATA} in the object store.`);
  return m.Name;
}

/** Lists a bucket the way Cameron's clients see it: see `objectsFrom`. */
export async function readObjects({ images, network, host, user, password, bucket, port }) {
  const env = rcloneEnv(host, user, password, port);
  const run = (args) =>
    docker(
      [
        "run",
        "--rm",
        "--pull",
        "never",
        "--network",
        network,
        ...envFlags(env),
        images.rclone,
        ...args,
      ],
      { env },
    );
  const listing = await run(["lsjson", "-R", "--files-only", "--metadata", `SRC:${bucket}`]);
  const hashes = await run(["hashsum", "sha256", "--download", `SRC:${bucket}`]);
  return objectsFrom(listing, hashes);
}

/**
 * tar the gateway's data volume (mounted read-only) into `<outDir>/files.tar`. As root: the
 * gateway runs as root and may write files only root can read, so tar as your own uid could fail
 * on Linux. The archive is then handed to you (`chownArgs`), so it isn't root-owned in your folder.
 */
export function archiveVolume({ images, volume, outDir }) {
  return docker([
    "run",
    "--rm",
    "--pull",
    "never",
    "--mount",
    `type=volume,src=${volume},dst=/src,readonly`,
    "--mount",
    `type=bind,src=${outDir},dst=/out`,
    images.tar,
    "sh",
    "-c",
    'tar "$@" -C /src -cf /out/files.tar . && ' + chownCommand("/out/files.tar"),
    "sh",
    ...TAR_FLAGS,
  ]);
}

/** `chown <you> <file>` on Linux and macOS, a no-op elsewhere (Docker Desktop on Windows). */
export function chownCommand(file) {
  return typeof process.getuid === "function"
    ? `chown ${process.getuid()}:${process.getgid()} ${file}`
    : "true";
}

/** Replace a volume's contents with an archive made by `archiveVolume` (as root, to restore owners). */
export async function extractIntoVolume({ images, volume, archiveDir }) {
  const base = ["run", "--rm", "--pull", "never", "--mount", `type=volume,src=${volume},dst=/dst`];
  await docker([...base, images.tar, "find", "/dst", "-mindepth", "1", "-delete"]);
  await docker([
    ...base,
    "--mount",
    `type=bind,src=${archiveDir},dst=/in,readonly`,
    images.tar,
    "tar",
    "--xattrs",
    "--xattrs-include=user.*",
    "-C",
    "/dst",
    "-xpf",
    "/in/files.tar",
  ]);
}

/** Owner-only on Linux and macOS: a backup holds every financial record. */
export const PRIVATE_DIR = 0o700;

/**
 * Why a restore into `into` is refused, or null. The dev stack publishes Postgres on
 * every interface with default credentials, so production records go there only when asked.
 */
export function restoreRefusal(manifest, into, flags) {
  if (into === "dev" && manifest.stack === "production" && !flags["allow-production-data"]) {
    return (
      "This is a backup of PRODUCTION, and the dev stack publishes Postgres (5544) on every " +
      "interface with default credentials: restoring it there would put " +
      "your real records on the network. Run the drill without --into dev, in a private scratch " +
      "stack. If you really want it in dev, add --allow-production-data."
    );
  }
  return null;
}
