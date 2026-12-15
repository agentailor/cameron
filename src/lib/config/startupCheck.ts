/**
 * What production refuses to start without. Pure: reads only the env it is given.
 * See docs/DEPLOYING.md ("Refusing to start").
 */
import { SECRET_KEY_ENV, parseKey } from "../crypto/secretBox";
import { findSignInProblems } from "../auth/config";
import { APP_URL_ENV, LEGACY_APP_URL_ENV, parseAppUrl } from "./app-url";
import { documentModelFromEnv } from "./documentModel";

type Env = Record<string, string | undefined>;

export interface StartupProblem {
  /** The variable the app reads. */
  variable: string;
  /** The variable to set with `docker compose --profile full`, when it differs. */
  composeVariable?: string;
  message: string;
}

/** The fallbacks the compose file used to ship with. */
const OLD_DB_PASSWORD = "password";
/** Credentials object stores ship with (MinIO, RustFS) or that anyone would try. Never valid in production. */
const KNOWN_DEFAULT_S3_CREDENTIALS = new Set(["minioadmin", "rustfsadmin", "admin", "password"]);

type Check = (env: Env) => StartupProblem | StartupProblem[] | null;

function secretKey(env: Env): StartupProblem | null {
  try {
    parseKey(env[SECRET_KEY_ENV]);
    return null;
  } catch (error) {
    return { variable: SECRET_KEY_ENV, message: (error as Error).message };
  }
}

function appUrl(env: Env): StartupProblem | null {
  const problem = { variable: APP_URL_ENV, composeVariable: "PROD_CAMERON_APP_URL" };
  const current = env[APP_URL_ENV];
  const legacy = env[LEGACY_APP_URL_ENV];
  const [name, raw] = current ? [APP_URL_ENV, current] : [LEGACY_APP_URL_ENV, legacy];
  if (!raw) {
    return {
      ...problem,
      message: `${APP_URL_ENV} is not set. Set it to the address you open Cameron at (e.g. https://cameron.example.com).`,
    };
  }
  try {
    parseAppUrl(raw, name);
    return null;
  } catch (error) {
    return { ...problem, message: (error as Error).message };
  }
}

function databaseUrl(env: Env): StartupProblem | null {
  const problem = { variable: "DATABASE_URL", composeVariable: "POSTGRES_PROD_PASSWORD" };
  const raw = env.DATABASE_URL;
  if (!raw) return { ...problem, message: "DATABASE_URL is not set." };
  let password: string;
  try {
    password = decodeURIComponent(new URL(raw).password);
  } catch {
    return {
      ...problem,
      message:
        "DATABASE_URL is not a valid postgresql:// URL. A password with characters such as / + @ # % : ? breaks it: use letters and digits only (openssl rand -hex 24).",
    };
  }
  if (password === OLD_DB_PASSWORD) {
    return {
      ...problem,
      message: `DATABASE_URL uses the old default password "${OLD_DB_PASSWORD}". Change the database user's password first (docs/DEPLOYING.md).`,
    };
  }
  return null;
}

function s3Credentials(env: Env): StartupProblem[] {
  const pairs = [
    ["S3_ACCESS_KEY_ID", "S3_PROD_ACCESS_KEY_ID"],
    ["S3_SECRET_ACCESS_KEY", "S3_PROD_SECRET_ACCESS_KEY"],
  ] as const;
  return pairs.flatMap(([variable, composeVariable]) => {
    const value = env[variable]?.trim();
    if (!value) return [{ variable, composeVariable, message: `${variable} is not set.` }];
    if (KNOWN_DEFAULT_S3_CREDENTIALS.has(value)) {
      return [
        {
          variable,
          composeVariable,
          message: `${variable} is a known default ("${value}"). Use a credential of your own.`,
        },
      ];
    }
    return [];
  });
}

/** Owner sign-in: without it, anyone who reaches the URL could use Cameron. docs/SIGN_IN.md. */
function signIn(env: Env): StartupProblem[] {
  return findSignInProblems(env).map((p) => ({
    variable: p.variable,
    message: `${p.variable} ${p.message}`,
  }));
}

/** Every check, in the order the problems are listed. */
/** Optional, but set wrong documents would be read by a model the owner didn't pick for them. */
function documentModel(env: Env): StartupProblem | null {
  const parsed = documentModelFromEnv(env);
  return parsed.ok ? null : { variable: parsed.variable, message: parsed.error };
}

const CHECKS: Check[] = [secretKey, appUrl, databaseUrl, s3Credentials, signIn, documentModel];

/** Every reason production would refuse to start, all at once. Empty means it can start. */
export function findStartupProblems(env: Env): StartupProblem[] {
  return CHECKS.flatMap((check) => check(env) ?? []);
}

/** Whether this process must pass the check: a production server, not the build. */
export function mustCheckStartup(env: Env): boolean {
  return env.NODE_ENV === "production" && env.NEXT_PHASE !== "phase-production-build";
}

/** One error listing every problem and the variable to set for each. */
export function formatStartupProblems(problems: StartupProblem[]): string {
  const lines = problems.map((p) => {
    const where = p.composeVariable ? ` (compose: set ${p.composeVariable})` : "";
    return `  - ${p.variable}${where}: ${p.message}`;
  });
  return [
    `Cameron refuses to start in production: ${problems.length} problem(s) to fix.`,
    ...lines,
    "See docs/DEPLOYING.md.",
  ].join("\n");
}
