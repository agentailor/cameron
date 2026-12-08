import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  compareCounts,
  compareObjects,
  composeImages,
  countDumpRows,
  dataVolume,
  databaseFromUrl,
  envFlags,
  envFromInspect,
  objectsFrom,
  parseArgs,
  rcloneEnv,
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
      "  versitygw:",
      "    image: versity/versitygw:v1.12.0@sha256:aa",
      "  createbucket:",
      "    image: rclone/rclone:1.70.3@sha256:bb",
      "  backup-tar:",
      "    image: debian:12.15-slim@sha256:cc",
    ].join("\n");
    expect(composeImages(text)).toEqual({
      postgres: "postgres:17.12-alpine",
      versitygw: "versity/versitygw:v1.12.0@sha256:aa",
      rclone: "rclone/rclone:1.70.3@sha256:bb",
      tar: "debian:12.15-slim@sha256:cc",
    });
  });

  it("refuses a compose file without one of them", () => {
    expect(() => composeImages("image: postgres:17")).toThrow(/versitygw/);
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

  const pdf = (over = {}) => ({
    key: "a.pdf",
    bytes: 1,
    sha256: "x",
    contentType: "application/pdf",
    contentDisposition: 'attachment; filename="a.pdf"',
    ...over,
  });

  it("names each object missing or changed, and ignores extra ones", () => {
    const expected = [pdf(), pdf({ key: "b.png", contentType: "image/png" })];
    const actual = [pdf({ sha256: "z" }), pdf({ key: "c.csv" })];
    expect(compareObjects(expected, actual)).toEqual([
      "a.pdf: contents differ",
      "b.png: missing after restore",
    ]);
  });

  it("catches lost metadata even when the bytes match", () => {
    const lost = pdf({ contentType: "text/plain; charset=utf-8", contentDisposition: null });
    expect(compareObjects([pdf()], [lost])).toEqual([
      "a.pdf: content type is text/plain; charset=utf-8, expected application/pdf",
      'a.pdf: content disposition is null, expected attachment; filename="a.pdf"',
    ]);
  });

  it("treats a missing and an absent disposition as the same", () => {
    expect(
      compareObjects([pdf({ contentDisposition: null })], [pdf({ contentDisposition: undefined })]),
    ).toEqual([]);
  });
});

describe("objectsFrom", () => {
  const hash = "a".repeat(64);
  const listing = JSON.stringify([
    {
      Path: "k1.pdf",
      Size: 5,
      IsDir: false,
      MimeType: "application/octet-stream",
      Metadata: { "content-type": "application/pdf", "content-disposition": "attachment" },
    },
    { Path: "k0.csv", Size: 2, IsDir: false, MimeType: "text/csv", Metadata: {} },
    { Path: "dir", IsDir: true },
  ]);

  it("joins the listing with the hashes, sorted by key, metadata first", () => {
    const hashes = `${hash}  k1.pdf
${"b".repeat(64)}  k0.csv
`;
    expect(objectsFrom(listing, hashes)).toEqual([
      {
        key: "k0.csv",
        bytes: 2,
        sha256: "b".repeat(64),
        contentType: "text/csv",
        contentDisposition: null,
      },
      {
        key: "k1.pdf",
        bytes: 5,
        sha256: hash,
        contentType: "application/pdf",
        contentDisposition: "attachment",
      },
    ]);
  });

  it("refuses an object without a hash, and reads an empty bucket", () => {
    expect(() =>
      objectsFrom(
        listing,
        `${hash}  k1.pdf
`,
      ),
    ).toThrow(/k0.csv/);
    expect(objectsFrom("", "")).toEqual([]);
  });
});

describe("helpers", () => {
  it("stamps in UTC", () => {
    expect(stamp(new Date("2026-12-05T10:20:30.123Z"))).toBe("20261205-102030");
  });

  it("reads a container's environment", () => {
    expect(envFromInspect(["A=1", "B=x=y", "junk"])).toEqual({ A: "1", B: "x=y" });
  });

  it("configures rclone from the environment, and passes only names on the command line", () => {
    const env = rcloneEnv("store", "u", "p/w");
    expect(env.RCLONE_CONFIG_SRC_ENDPOINT).toBe("http://store:7070");
    expect(env.RCLONE_CONFIG_SRC_SECRET_ACCESS_KEY).toBe("p/w");
    expect(envFlags(env).filter((f) => f !== "-e")).toEqual(Object.keys(env));
  });

  it("finds the volume at the gateway's data directory", () => {
    const mounts = [
      { Type: "bind", Source: "/x", Destination: "/other" },
      { Type: "volume", Name: "cameron-ai_versity_data", Destination: "/data" },
    ];
    expect(dataVolume(mounts)).toBe("cameron-ai_versity_data");
    expect(() => dataVolume([])).toThrow(/No named volume/);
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

describe("databaseFromUrl", () => {
  it("reads host, port, user, password and database, decoding escapes", () => {
    expect(databaseFromUrl("postgresql://cameron:p%40ss@db-prod:5432/cameron")).toEqual({
      host: "db-prod",
      port: "5432",
      user: "cameron",
      password: "p@ss",
      name: "cameron",
      sslmode: null,
    });
  });

  it("defaults the port and keeps only an sslmode libpq understands", () => {
    expect(databaseFromUrl("postgres://u:pw@h/db?sslmode=require&x=1")).toMatchObject({
      port: "5432",
      name: "db",
      sslmode: "require",
    });
    expect(databaseFromUrl("postgres://u:pw@h/db?sslmode=no-verify").sslmode).toBeNull();
  });

  it("refuses what isn't a full postgresql:// URL", () => {
    expect(() => databaseFromUrl("")).toThrow(/not a valid URL/);
    expect(() => databaseFromUrl("mysql://u:p@h/db")).toThrow(/not a postgresql/);
    expect(() => databaseFromUrl("postgresql://h/db")).toThrow(/no host, user or database/);
  });
});
