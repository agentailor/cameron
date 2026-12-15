import { describe, expect, it } from "vitest";
import { findStartupProblems, formatStartupProblems, mustCheckStartup } from "./startupCheck";

const GOOD = {
  CAMERON_SECRET_KEY: Buffer.alloc(32, 7).toString("base64"),
  CAMERON_APP_URL: "https://cameron.example.com",
  DATABASE_URL: "postgresql://user:s3cret-pw@db-prod:5432/mydb",
  S3_ACCESS_KEY_ID: "cameron",
  S3_SECRET_ACCESS_KEY: "a-long-random-secret",
  CAMERON_OIDC_ISSUER: "https://id.example.com",
  CAMERON_OIDC_CLIENT_ID: "cameron",
  CAMERON_OIDC_CLIENT_SECRET: "client-secret",
  CAMERON_OWNERS: "owner@example.com",
};

const variables = (env: Record<string, string | undefined>) =>
  findStartupProblems(env).map((p) => p.variable);

describe("findStartupProblems", () => {
  it("finds nothing in a good production env", () => {
    expect(findStartupProblems(GOOD)).toEqual([]);
  });

  it("lists every problem at once, not the first", () => {
    expect(variables({})).toEqual([
      "CAMERON_SECRET_KEY",
      "CAMERON_APP_URL",
      "DATABASE_URL",
      "S3_ACCESS_KEY_ID",
      "S3_SECRET_ACCESS_KEY",
      "CAMERON_OIDC_ISSUER",
      "CAMERON_OIDC_CLIENT_ID",
      "CAMERON_OIDC_CLIENT_SECRET",
      "CAMERON_OWNERS",
    ]);
  });

  it("refuses to start without owner sign-in", () => {
    expect(variables({ ...GOOD, CAMERON_OWNERS: undefined })).toEqual(["CAMERON_OWNERS"]);
    expect(variables({ ...GOOD, CAMERON_OWNERS: "owner@example.com, not-an-email" })).toEqual([
      "CAMERON_OWNERS",
    ]);
    expect(variables({ ...GOOD, CAMERON_OIDC_ISSUER: "http://id.example.com" })).toEqual([
      "CAMERON_OIDC_ISSUER",
    ]);
    const [problem] = findStartupProblems({ ...GOOD, CAMERON_OIDC_CLIENT_SECRET: " " });
    expect(problem.message).toMatch(/^CAMERON_OIDC_CLIENT_SECRET is not set/);
    expect(problem.composeVariable).toBeUndefined();
  });

  it("refuses a missing or malformed secret key", () => {
    expect(variables({ ...GOOD, CAMERON_SECRET_KEY: "" })).toEqual(["CAMERON_SECRET_KEY"]);
    const [problem] = findStartupProblems({ ...GOOD, CAMERON_SECRET_KEY: "dG9vIHNob3J0" });
    expect(problem.message).toMatch(/must be 32 bytes/);
  });

  it("refuses a missing or invalid app URL and names the compose variable", () => {
    const [missing] = findStartupProblems({ ...GOOD, CAMERON_APP_URL: undefined });
    expect(missing).toMatchObject({
      variable: "CAMERON_APP_URL",
      composeVariable: "PROD_CAMERON_APP_URL",
    });
    const [invalid] = findStartupProblems({ ...GOOD, CAMERON_APP_URL: "cameron.example.com" });
    expect(invalid.message).toMatch(/not an absolute URL/);
    expect(variables({ ...GOOD, CAMERON_APP_URL: "https://x.example.com/app" })).toEqual([
      "CAMERON_APP_URL",
    ]);
  });

  it("accepts the deprecated NEXT_PUBLIC_APP_URL, as the app does", () => {
    const env = {
      ...GOOD,
      CAMERON_APP_URL: undefined,
      NEXT_PUBLIC_APP_URL: "https://old.example.com",
    };
    expect(findStartupProblems(env)).toEqual([]);
  });

  it("refuses the old database password, even URL-encoded", () => {
    const old = "postgresql://user:password@db-prod:5432/mydb";
    expect(variables({ ...GOOD, DATABASE_URL: old })).toEqual(["DATABASE_URL"]);
    const encoded = "postgresql://user:passw%6Frd@db-prod:5432/mydb";
    expect(variables({ ...GOOD, DATABASE_URL: encoded })).toEqual(["DATABASE_URL"]);
    expect(variables({ ...GOOD, DATABASE_URL: "not a url" })).toEqual(["DATABASE_URL"]);
  });

  it("points an unparsable DATABASE_URL at a password with special characters", () => {
    const broken = "postgresql://user:ab/c+d@db-prod:5432/mydb";
    const [problem] = findStartupProblems({ ...GOOD, DATABASE_URL: broken });
    expect(problem.variable).toBe("DATABASE_URL");
    expect(problem.message).toMatch(/password with characters/);
    expect(problem.message).toMatch(/letters and digits only/);
  });

  it("refuses known default credentials (MinIO's, RustFS's) for either S3 credential", () => {
    expect(variables({ ...GOOD, S3_ACCESS_KEY_ID: "rustfsadmin" })).toEqual(["S3_ACCESS_KEY_ID"]);
    expect(variables({ ...GOOD, S3_SECRET_ACCESS_KEY: "admin" })).toEqual(["S3_SECRET_ACCESS_KEY"]);
    expect(variables({ ...GOOD, S3_ACCESS_KEY_ID: "minioadmin" })).toEqual(["S3_ACCESS_KEY_ID"]);
    expect(variables({ ...GOOD, S3_SECRET_ACCESS_KEY: " minioadmin " })).toEqual([
      "S3_SECRET_ACCESS_KEY",
    ]);
  });
});

describe("findStartupProblems: the model for reading documents", () => {
  it("is optional", () => {
    expect(findStartupProblems(GOOD)).toEqual([]);
  });

  it("refuses variables set half-way, which would otherwise read with the chat model", () => {
    expect(variables({ ...GOOD, CAMERON_DOCUMENT_MODEL: "gemini-2.5-flash" })).toEqual([
      "CAMERON_DOCUMENT_MODEL_PROVIDER",
    ]);
    expect(
      variables({
        ...GOOD,
        CAMERON_DOCUMENT_MODEL_PROVIDER: "openai-compatible",
        CAMERON_DOCUMENT_MODEL: "llava",
      }),
    ).toEqual(["CAMERON_DOCUMENT_MODEL_BASE_URL"]);
  });
});

describe("formatStartupProblems", () => {
  it("lists each variable, its compose name and the fix in one message", () => {
    const text = formatStartupProblems(
      findStartupProblems({ ...GOOD, CAMERON_SECRET_KEY: "", S3_ACCESS_KEY_ID: "minioadmin" }),
    );
    expect(text).toMatch(/^Cameron refuses to start in production: 2 problem/);
    expect(text).toContain("CAMERON_SECRET_KEY:");
    expect(text).toContain("S3_ACCESS_KEY_ID (compose: set S3_PROD_ACCESS_KEY_ID)");
    expect(text).toContain("docs/DEPLOYING.md");
  });
});

describe("mustCheckStartup", () => {
  it("checks a production server only, never the build or development", () => {
    expect(mustCheckStartup({ NODE_ENV: "production" })).toBe(true);
    expect(mustCheckStartup({ NODE_ENV: "production", NEXT_PHASE: "phase-production-build" })).toBe(
      false,
    );
    expect(mustCheckStartup({ NODE_ENV: "development" })).toBe(false);
    expect(mustCheckStartup({ NODE_ENV: "test" })).toBe(false);
  });
});
