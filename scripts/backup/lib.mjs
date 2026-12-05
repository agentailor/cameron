// Shared by backup.mjs and restore.mjs. Plain Node, no dependencies: a backup must run from a
// clone with nothing installed. Everything here that doesn't call docker is pure and tested.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The two stacks of compose.yaml, by container name. Nothing else is ever addressed. */
export const STACKS = {
  production: { label: "PRODUCTION", db: "cameron-ai-db-prod", minio: "cameron-ai-minio-prod" },
  dev: { label: "dev", db: "cameron-ai-db", minio: "cameron-ai-minio" },
};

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

/**
 * The images compose.yaml already uses, read from it so a pin bump needs no edit here. The
 * scripts run them with `--pull never`: MinIO's images can't be pulled any more.
 */
export function composeImages(composeText) {
  const find = (prefix) => {
    const m = composeText.match(new RegExp(`^\\s*image:\\s*(${prefix}\\S*)\\s*$`, "m"));
    if (!m) throw new Error(`compose.yaml has no ${prefix} image.`);
    return m[1];
  };
  return {
    postgres: find("postgres:"),
    minio: find("quay\\.io/minio/minio:"),
    mc: find("quay\\.io/minio/mc:"),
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
 * An `mc` host alias as an environment value (`MC_HOST_<alias>`), so mc writes no config file
 * and the credentials never appear in a command line.
 */
export function mcHost(host, user, password) {
  return `http://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:9000`;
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

/** Every file under `dir`, with its path relative to it (always `/`-separated), size and hash. */
export async function listFiles(dir) {
  const out = [];
  async function walk(current) {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) {
        out.push({
          key: relative(dir, full).split(sep).join("/"),
          bytes: (await stat(full)).size,
          sha256: await sha256File(full),
        });
      }
    }
  }
  await walk(dir);
  return out.sort((a, b) => a.key.localeCompare(b.key));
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

/** Same for files: each expected key must come back with the same size and hash. */
export function compareFiles(expected, actual) {
  const byKey = new Map(actual.map((f) => [f.key, f]));
  const problems = [];
  for (const file of expected) {
    const got = byKey.get(file.key);
    if (!got) problems.push(`${file.key}: missing after restore`);
    else if (got.sha256 !== file.sha256) problems.push(`${file.key}: contents differ`);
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
  };
}

/** Refuses an image that isn't already on this machine: these scripts never pull. */
export async function requireLocalImage(image) {
  try {
    await docker(["image", "inspect", "--format", "{{.Id}}", image]);
  } catch {
    throw new Error(
      `The image ${image} is not on this machine, and this script never pulls one. ` +
        "It is the one compose.yaml uses: see docs/DEPLOYING.md (Images).",
    );
  }
}

/** Owner-only on Linux and macOS: a backup holds every financial record. */
export const PRIVATE_DIR = 0o700;

/** On Linux/macOS, run helper containers as you, so their files in a bind mount are yours. */
export function userArgs() {
  return typeof process.getuid === "function"
    ? ["--user", `${process.getuid()}:${process.getgid()}`]
    : [];
}

/**
 * Why a restore into `into` is refused, or null. The dev stack publishes Postgres and MinIO on
 * every interface with default credentials, so production records go there only when asked.
 */
export function restoreRefusal(manifest, into, flags) {
  if (into === "dev" && manifest.stack === "production" && !flags["allow-production-data"]) {
    return (
      "This is a backup of PRODUCTION, and the dev stack publishes Postgres (5544) and MinIO " +
      "(9100/9101) on every interface with default credentials: restoring it there would put " +
      "your real records on the network. Run the drill without --into dev, in a private scratch " +
      "stack. If you really want it in dev, add --allow-production-data."
    );
  }
  return null;
}
