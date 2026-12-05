import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  compareCounts,
  compareFiles,
  composeImages,
  countDumpRows,
  envFromInspect,
  mcHost,
  parseArgs,
  restoreRefusal,
  stamp,
} from "./lib.mjs";

let dir;
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("parseArgs", () => {
  it("reads --name value, --name=value, bare flags and positionals", () => {
    expect(parseArgs(["backups/x", "--into", "dev", "--stack=dev", "--keep"])).toEqual({
      flags: { into: "dev", stack: "dev", keep: true },
      positional: ["backups/x"],
    });
  });
});

describe("composeImages", () => {
  it("reads the pinned images from compose.yaml's text", () => {
    const text = [
      "  db:",
      "    image: postgres:17.12-alpine",
      "  minio:",
      "    image: quay.io/minio/minio:RELEASE.1@sha256:aa",
      "  createbuckets:",
      "    image: quay.io/minio/mc:RELEASE.2@sha256:bb",
    ].join("\n");
    expect(composeImages(text)).toEqual({
      postgres: "postgres:17.12-alpine",
      minio: "quay.io/minio/minio:RELEASE.1@sha256:aa",
      mc: "quay.io/minio/mc:RELEASE.2@sha256:bb",
    });
  });

  it("refuses a compose file without one of them", () => {
    expect(() => composeImages("image: postgres:17")).toThrow(/minio/);
  });
});

describe("countDumpRows", () => {
  it("counts the rows of each COPY block, including empty tables", async () => {
    dir = await mkdtemp(join(tmpdir(), "cameron-backup-test-"));
    const file = join(dir, "dump.sql");
    await writeFile(
      file,
      [
        "COPY public.category (id, name) FROM stdin;",
        "1\tFood",
        "2\tRent with a \\n newline",
        "\\.",
        "",
        'COPY public."user" (id) FROM stdin;',
        "\\.",
        "COPY drizzle.__drizzle_migrations (id, hash) FROM stdin;",
        "1\tabc",
        "\\.",
      ].join("\r\n"),
    );
    expect(await countDumpRows(file)).toEqual({
      "public.category": 2,
      'public."user"': 0,
      "drizzle.__drizzle_migrations": 1,
    });
  });
});

describe("comparisons", () => {
  it("names each table whose count differs or is missing", () => {
    expect(compareCounts({ a: 1, b: 2, c: 3 }, { a: 1, b: 5 })).toEqual([
      "b: 5 rows, expected 2",
      "c: missing after restore (expected 3 rows)",
    ]);
  });

  it("names each file missing or changed, and ignores extra ones", () => {
    const expected = [
      { key: "a.pdf", bytes: 1, sha256: "x" },
      { key: "b.png", bytes: 1, sha256: "y" },
    ];
    const actual = [
      { key: "a.pdf", bytes: 1, sha256: "z" },
      { key: "c.csv", bytes: 1, sha256: "w" },
    ];
    expect(compareFiles(expected, actual)).toEqual([
      "a.pdf: contents differ",
      "b.png: missing after restore",
    ]);
  });
});

describe("helpers", () => {
  it("stamps in UTC", () => {
    expect(stamp(new Date("2026-12-05T10:20:30.123Z"))).toBe("20261205-102030");
  });

  it("reads a container's environment", () => {
    expect(envFromInspect(["A=1", "B=x=y", "junk"])).toEqual({ A: "1", B: "x=y" });
  });

  it("percent-encodes credentials in an mc host", () => {
    expect(mcHost("minio", "u@s", "p/w:d")).toBe("http://u%40s:p%2Fw%3Ad@minio:9000");
  });
});

describe("restoreRefusal", () => {
  const production = { stack: "production" };

  it("refuses a production backup into dev without the explicit flag", () => {
    expect(restoreRefusal(production, "dev", {})).toMatch(/every interface/);
  });

  it("allows it with --allow-production-data", () => {
    expect(restoreRefusal(production, "dev", { "allow-production-data": true })).toBeNull();
  });

  it("allows a production backup into scratch, and a dev backup into dev", () => {
    expect(restoreRefusal(production, "scratch", {})).toBeNull();
    expect(restoreRefusal({ stack: "dev" }, "dev", {})).toBeNull();
  });
});
