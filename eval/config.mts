/**
 * Every knob that decides what an eval run does — model, run policy, limits, sandbox DB.
 *
 * Config owns WHAT (model id, counts, timeouts); the other modules own HOW (building the agent,
 * driving Postgres). Answering "what will this run cost and how many API calls is it?" should
 * never take more than this file.
 *
 * Not a `.env`: the values live here with the reasoning next to them, typed and committed.
 * Individual knobs still take an env override for one-off comparisons.
 */

/**
 * Model under test. `EVAL_MODEL=claude-sonnet-5 pnpm eval` to compare without editing code.
 *
 * `EVAL_PROVIDER` reaches the app's other providers; `openai-compatible` also needs
 * `EVAL_BASE_URL` (and `OPENAI_COMPATIBLE_API_KEY` in `.env.eval` if the endpoint wants one):
 *
 *   $env:EVAL_PROVIDER="openai-compatible"
 *   $env:EVAL_BASE_URL="http://localhost:11434/v1"
 *   $env:EVAL_MODEL="muse-spark-1.3-contributor"; pnpm eval
 */
export const MODEL = {
  provider: process.env.EVAL_PROVIDER ?? "anthropic",
  /** Pinned here: the app's model is owner-configured, so evals name their own. */
  name: process.env.EVAL_MODEL ?? "claude-haiku-5-5",
  baseUrl: process.env.EVAL_BASE_URL ?? null,
} as const;

/**
 * The model that plays the USER in a simulated case, pinned SEPARATELY from the model under test.
 *
 * Separate on purpose: moved together, a suite-wide swing could not be attributed — you would not
 * know whether the agent got worse or the user got weirder. Treat a change here the way you would
 * treat a fixture change: it invalidates comparison with older reports, which is why every report
 * records it.
 *
 * No temperature: Haiku 5.5 rejects any but the default, so the simulator runs at the model's
 * default and its variance is part of the measurement. Deliberately small and boring: its job is
 * to relay a fact from a list, not to reason.
 */
export const SIMULATOR_MODEL = {
  provider: "openrouter",
  name: process.env.EVAL_SIMULATOR_MODEL ?? "anthropic/claude-haiku-5.5",
  /**
   * OpenRouter's OpenAI-compatible endpoint, with its OWN key. Not the app's `openai-compatible`
   * provider: that reads `OPENAI_COMPATIBLE_API_KEY`, which the model under test may already use
   * for a different endpoint — one key would then be sent to two hosts.
   */
  baseUrl: "https://openrouter.ai/api/v1",
  apiKeyEnv: "OPENROUTER_API_KEY",
} as const;

/**
 * How many times to run each case, and how many must pass (pass@k).
 *
 * The default is ONE run. Repeating is opt-in per case, because repeats buy information only where
 * the behavior is genuinely unstable — see "Run policy" in eval/README.md for when to spend them.
 *
 * A project that gates merges on its evals would default the other way: there, an unrepeated green
 * can't be told apart from a lucky one. Cameron's suite is a teaching artifact and gates nothing,
 * so paying 3x on every case buys nothing on most of them.
 */
export const RUN_POLICY = {
  /** The default. Enough for a structural assertion that is near-deterministic. */
  single: { n: 1, passK: 1 },
  /** Repeat and require a majority — for behavior known to vary run to run. */
  majority: { n: 3, passK: 2 },
  /** Unanimous — for a wrong outcome that is silent, unrecoverable, or both. */
  strict: { n: 3, passK: 3 },
  fast: { n: 1, passK: 1 },
} as const;

export type RunPolicy = (typeof RUN_POLICY)[keyof typeof RUN_POLICY];

/**
 * The default for a case with a simulated `user` — an exception to the opt-in rule above, because a
 * simulated conversation compounds the simulator's variance with the agent's (see eval/README.md).
 *
 * `majority` rather than `strict`: unanimity across compounded variance produces reds that mean
 * "the conversation went differently", not "the agent regressed". A simulated case whose wrong
 * outcome is SILENT can still opt into `strict` and say why.
 */
export const SIMULATED_DEFAULT = RUN_POLICY.majority;

/** Cap on user turns when a simulated case doesn't set its own. */
export const DEFAULT_MAX_TURNS = 6;

/** `EVAL_MODE=fast` collapses every case to one run. */
export const FAST_MODE = process.env.EVAL_MODE === "fast";

/**
 * `EVAL_RUNS=5 pnpm eval <id>` forces n runs on every selected case, requiring ALL to pass.
 *
 * For deliberately measuring stability — a behavior that passed once is not known to be reliable,
 * and a case's own policy is set for routine runs, not for interrogating a fresh change. Ignored
 * in fast mode, which means the opposite thing.
 */
export const FORCED_RUNS = process.env.EVAL_RUNS ? Number(process.env.EVAL_RUNS) : undefined;

/**
 * `EVAL_ASK_OWNER=on|off` offers or withholds `ask_owner` in every selected chat case, whatever the
 * case says: `off` for a baseline without it, `on` for how existing cases do with it.
 */
export const ASK_OWNER = process.env.EVAL_ASK_OWNER;
if (ASK_OWNER && ASK_OWNER !== "on" && ASK_OWNER !== "off") {
  throw new Error(`EVAL_ASK_OWNER must be "on" or "off", not "${ASK_OWNER}"`);
}

export const LIMITS = {
  /** Bounds the agent loop: a case that keeps calling tools fails instead of burning budget. */
  recursionLimit: 25,
  /**
   * Per AGENT TURN wall clock — one user message in, one reply out. Generous: a slow answer is a
   * finding, not a harness failure.
   */
  timeoutMs: 120_000,
  /**
   * Whole-conversation budget for a simulated case, across every turn.
   *
   * Separate from `timeoutMs` because a simulated conversation has an unknown number of turns: one
   * signal covering all of them would abort mid-conversation and surface as a THROW, which reads as
   * an agent crash. Running out of budget is `inconclusive` instead.
   */
  conversationTimeoutMs: 600_000,
} as const;

/**
 * The sandbox database, provisioned by `compose.eval.yaml` on its own port. Not `localhost`: on
 * Windows that can go through a WSL relay that drops connections in the middle of a run.
 */
export const DATABASE = {
  url: process.env.DATABASE_URL ?? "postgresql://user:password@127.0.0.1:5545/cameron_eval",
  /** `db.mts` refuses to TRUNCATE anything else. */
  name: "cameron_eval",
} as const;
