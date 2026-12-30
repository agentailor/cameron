import {
  ASK_OWNER,
  DATABASE,
  FAST_MODE,
  FORCED_RUNS,
  MODEL,
  RUN_POLICY,
  SIMULATED_DEFAULT,
  SIMULATOR_MODEL,
} from "./config.mts";
import {
  emptyLedger,
  prepareDatabase,
  resetToFixture,
  seedConfig,
  seedLedger,
  seedMemories,
  seedOwnTasks,
} from "./db.mts";
import { mockResolveTool, mockServers } from "./mcpMocks.mts";
import { refreshOwnTasks } from "../src/lib/tasks/registry.ts";
import { seed } from "./seed.mts";
import { runCase } from "./runner.mts";
import { cases } from "./cases/index.mts";
import { buildReport, spentOn, spentText, writeReport } from "./report.mts";
import type { EvalCase, GradeResult, RunCapture } from "./types.mts";

/**
 * Eval entry point: reset the sandbox DB, seed it, run every case against the real agent, print
 * results. Exits non-zero if any case failed.
 *
 * These are slow, paid, non-deterministic LLM runs — never part of `pnpm test`.
 */

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const green = (s: string) => `\x1b[32m${s}\x1b[0m`;
const red = (s: string) => `\x1b[31m${s}\x1b[0m`;
const yellow = (s: string) => `\x1b[33m${s}\x1b[0m`;

interface CaseOutcome {
  testCase: EvalCase;
  runsAttempted: number;
  runsPassed: number;
  passed: boolean;
  /** True when the case declared `skip` — reported, never executed, never counted as a failure. */
  skipped?: boolean;
  /**
   * Every run produced no gradeable evidence, so the case tested nothing. Reported separately from
   * a failure and does NOT fail the build — but printed loudly, because silent inconclusives are
   * how coverage decays unnoticed.
   */
  inconclusive?: boolean;
  /** Per-run grader results, for printing failures. */
  perRun: { results: GradeResult[]; capture: RunCapture; seconds: number }[];
}

/** The tools, and the prompt section, by what is running: chat, a task run or an email run. */
function surfaceTools(testCase: EvalCase): {
  askOwner?: "chat" | "task";
  ownerTasks?: boolean;
} {
  const surface = testCase.runsAs ?? "chat";
  if (surface === "task") return { askOwner: "task" };
  if (surface === "email") return {};
  return { ownerTasks: true, askOwner: ASK_OWNER === "off" ? undefined : "chat" };
}

// `-v` prints per-run timing and the tool trajectory as it goes.
const verbose = process.argv.includes("-v");

/** Both pools keep idle connections open, which holds the event loop past the last result. */
async function closePools(): Promise<void> {
  try {
    const { postgresCheckpointer } = await import("../src/lib/agent/memory.ts");
    await (postgresCheckpointer as unknown as { end?: () => Promise<void> }).end?.();
  } catch {
    // Never ran / already closed.
  }
  try {
    const pool = (globalThis as { pool?: { end?: () => Promise<void> } }).pool;
    await pool?.end?.();
  } catch {
    // Never ran / already closed.
  }
}

async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith("-"));

  // `EVAL_MODE=fast pnpm eval …` is bash syntax. In PowerShell there is no inline env-var prefix,
  // so it arrives here as a literal argument and the run silently does the wrong thing.
  const misplacedEnv = args.find((a) => a.includes("="));
  if (misplacedEnv) {
    const [name, value] = misplacedEnv.split("=");
    console.error(
      `\n"${misplacedEnv}" was passed as an argument, not an environment variable.\n\n` +
        `  PowerShell:  $env:${name}="${value}"; pnpm eval\n` +
        `  bash:        ${misplacedEnv} pnpm eval\n`,
    );
    process.exit(1);
  }

  // Fail before spending a run: without a URL every run throws, which reads as a model failure.
  if (MODEL.provider === "openai-compatible" && !MODEL.baseUrl) {
    console.error(
      [
        "",
        "EVAL_PROVIDER=openai-compatible needs an endpoint.",
        "",
        '  PowerShell:  $env:EVAL_BASE_URL="http://localhost:11434/v1"',
        "  bash:        EVAL_BASE_URL=http://localhost:11434/v1",
        "",
      ].join("\n"),
    );
    process.exit(1);
  }

  // Match on id OR tag: an id-only filter silently drops cases whose name doesn't happen to
  // contain the filter word, which looks like a complete run.
  const matches = (c: EvalCase, filter: string) =>
    c.id.includes(filter) || (c.tags ?? []).includes(filter);
  // Every filter must match something: a mistyped one beside a good one would run less than asked.
  const unmatched = args.find((a) => !cases.some((c) => matches(c, a)));
  if (unmatched) {
    const tags = [...new Set(cases.flatMap((c) => c.tags ?? []))];
    console.error(
      `No cases match "${unmatched}".\n  ids:  ${cases.map((c) => c.id).join(", ")}\n  tags: ${tags.join(", ")}`,
    );
    process.exit(1);
  }

  const selected = args.length ? cases.filter((c) => args.some((a) => matches(c, a))) : cases;
  // Naming a skipped case in full runs it: a known-red case is there to be worked on.
  const isSkipped = (c: EvalCase) => Boolean(c.skip) && !args.includes(c.id);
  // One run unless the case opts into repeats. `EVAL_MODE=fast` forces one everywhere while
  // iterating; `EVAL_RUNS=n` forces n everywhere (all must pass) to interrogate stability.
  // A simulated case defaults higher — simulator variance stacks on agent variance.
  const forced = FORCED_RUNS ? { n: FORCED_RUNS, passK: FORCED_RUNS } : undefined;
  const policyOf = (c: EvalCase) =>
    FAST_MODE
      ? RUN_POLICY.fast
      : (forced ?? c.runs ?? (c.user ? SIMULATED_DEFAULT : RUN_POLICY.single));
  const totalRuns = selected.reduce((n, c) => n + (isSkipped(c) ? 0 : policyOf(c).n), 0);

  console.log(bold(`\nCameron evals — ${selected.length} case(s), ${totalRuns} run(s)`));
  console.log(dim(`  model: ${MODEL.provider} / ${MODEL.name}${FAST_MODE ? "  [fast mode]" : ""}`));
  if (ASK_OWNER) console.log(dim(`  ask_owner in chat: ${ASK_OWNER}`));

  const db = await prepareDatabase();
  console.log(dim(`  db: ${db.name} (sandbox, wiped)`));
  await seed(DATABASE.url);
  console.log(dim(`  seeded\n`));

  // Import AFTER DATABASE_URL is set — the db client binds the URL at module load.
  process.env.DATABASE_URL = DATABASE.url;
  const { getAgent } = await import("../src/lib/agent/index.ts");

  const outcomes: CaseOutcome[] = [];
  try {
    for (const testCase of selected) {
      if (isSkipped(testCase)) {
        console.log(`  ${testCase.id} ${dim("SKIP")}`);
        outcomes.push({
          testCase,
          runsAttempted: 0,
          runsPassed: 0,
          passed: true,
          skipped: true,
          perRun: [],
        });
        continue;
      }

      const { n, passK } = policyOf(testCase);
      process.stdout.write(`  ${testCase.id} `);

      const perRun: CaseOutcome["perRun"] = [];
      for (let i = 0; i < n; i++) {
        // Every run starts from the fixture, including read-only ones: a mutating case upstream
        // leaves rows behind, and the next case asserting a TOTAL silently reads fixture +
        // leftovers. Resetting only mutating cases made case ORDER decide the result.
        await resetToFixture();
        // The owner's tasks are cached in memory; the reset emptied their table.
        await refreshOwnTasks();
        if (testCase.emptyLedger) await emptyLedger();
        // After the reset, or the seeded settings would be wiped by it.
        if (testCase.config) await seedConfig(testCase.config);
        if (testCase.ledger) await seedLedger(testCase.ledger);
        if (testCase.memories) await seedMemories(testCase.memories);
        if (testCase.ownTasks) {
          await seedOwnTasks(testCase.ownTasks);
          await refreshOwnTasks();
        }

        // A fresh agent per MESSAGE, as in the app: tools such as `recall` read the database when
        // the agent is built. Threads are unique per run, so no checkpointer state leaks between runs.
        // `bypassApprovalForEval` omits `approvalGateMiddleware` entirely — it is the harness-only
        // escape hatch (no HTTP path can set it), so a case testing the gate must NOT set it.
        // Grants only narrow a live gate; without `approval` there is no gate to narrow.
        if (testCase.grants && !testCase.approval) {
          throw new Error(`${testCase.id}: grants need approval set (the gate must be live)`);
        }
        const agentFor = () =>
          getAgent({
            provider: MODEL.provider,
            model: MODEL.name,
            baseUrl: MODEL.baseUrl,
            bypassApprovalForEval: !testCase.approval,
            ...(testCase.grants ? { preApprovedTools: [...testCase.grants] } : {}),
            ...(testCase.contextClearing
              ? { contextClearingForEval: testCase.contextClearing }
              : {}),
            ...surfaceTools(testCase),
            ...(testCase.mcp
              ? { mcpForEval: { servers: mockServers, resolveTool: mockResolveTool } }
              : {}),
          });
        const t0 = Date.now();
        const capture = await runCase(agentFor as never, testCase);
        const seconds = (Date.now() - t0) / 1000;
        const secs = seconds.toFixed(1);

        // An invoke that threw is a HARNESS problem until proven otherwise — say so loudly
        // rather than folding it into the pass/fail count as a quiet failure.
        if (capture.error) {
          console.log(red(`\n    ✗ run ${i + 1} threw after ${secs}s: ${capture.error}`));
        } else if (capture.inconclusive) {
          console.log(
            yellow(
              `\n    ? run ${i + 1} inconclusive after ${secs}s: ${capture.inconclusive.reason}`,
            ),
          );
        } else if (verbose) {
          const tools = capture.trajectory.map((t) => t.name).join(" → ") || "(none)";
          const gated = capture.interrupts.map((t) => t.name).join(", ");
          console.log(
            dim(`\n    run ${i + 1} ${secs}s | ${tools}${gated ? ` | paused: ${gated}` : ""}`),
          );
        }

        // Graders may be async (rowCountInStore reads the sandbox DB back). An inconclusive run
        // gets NO verdicts at all.
        const results = capture.inconclusive
          ? []
          : capture.error
            ? [{ graderId: "invoke", passed: false, reason: capture.error }]
            : await Promise.all(testCase.graders.map((g) => g.grade(capture)));
        perRun.push({ results, capture, seconds });
        process.stdout.write(
          capture.inconclusive
            ? yellow("?")
            : results.every((r) => r.passed)
              ? green("•")
              : red("•"),
        );
      }

      // An inconclusive run shrinks the DENOMINATOR rather than counting as a fail, so a `strict`
      // case with one inconclusive run is graded 2/2, not 2/3. See "Inconclusive" in the README.
      const conclusive = perRun.filter((r) => !r.capture.inconclusive);
      const inconclusive = conclusive.length === 0;
      const runsPassed = conclusive.filter((r) => r.results.every((x) => x.passed)).length;
      const passed = !inconclusive && runsPassed >= Math.min(passK, conclusive.length);

      const label = inconclusive ? yellow("INCONCLUSIVE") : passed ? green("PASS") : red("FAIL");
      console.log(
        ` ${label} ${dim(`(${runsPassed}/${conclusive.length || n}) ${spentText(spentOn(perRun))}`)}`,
      );
      outcomes.push({ testCase, runsAttempted: n, runsPassed, passed, inconclusive, perRun });
    }
  } finally {
    // Seeded data stays — the next run wipes it, so a failure is left inspectable.
    await closePools();
  }

  // Detail for failures only — a passing case needs no explanation.
  const failed = outcomes.filter((o) => !o.passed && !o.skipped && !o.inconclusive);
  for (const o of failed) {
    console.log(bold(`\n─── ${o.testCase.id} ───`));
    if (o.testCase.description) console.log(dim(o.testCase.description));
    o.perRun.forEach((run, i) => {
      const bad = run.results.filter((r) => !r.passed);
      if (bad.length === 0) return;
      console.log(`\n  run ${i + 1}:`);
      for (const r of bad)
        console.log(red(`    ✗ ${r.graderId}`) + (r.reason ? ` — ${r.reason}` : ""));
      const tools = run.capture.trajectory.map((t) => t.name).join(" → ") || "(none)";
      console.log(dim(`    tools: ${tools}`));
      const answer = run.capture.finalText.replace(/\s+/g, " ").slice(0, 200);
      console.log(dim(`    said: ${answer}${answer.length >= 200 ? "…" : ""}`));
    });
  }

  // Inconclusive cases get their own block. They do not fail the build, so if they were quiet
  // they would be invisible — and a case that silently stops testing anything is worse than a red.
  const unresolved = outcomes.filter((o) => o.inconclusive);
  for (const o of unresolved) {
    console.log(bold(`\n─── ${o.testCase.id} ${yellow("(inconclusive)")} ───`));
    o.perRun.forEach((run, i) => {
      const why = run.capture.inconclusive;
      if (!why) return;
      console.log(yellow(`  run ${i + 1}: ${why.reason}`) + dim(` — ${why.detail}`));
    });
  }

  const skipped = outcomes.filter((o) => o.skipped).length;
  const inconclusiveCount = unresolved.length;
  // Counted separately from the cases above: a case can pass 2/3 with one stalled run, and
  // that run is invisible in the case-level number.
  const stalledRuns = outcomes.reduce(
    (n, o) => n + o.perRun.filter((r) => r.capture.inconclusive).length,
    0,
  );
  const graded = outcomes.length - skipped - inconclusiveCount;
  const passedCount = graded - failed.length;
  console.log(
    bold(`\n${passedCount}/${graded} cases passed`) +
      (skipped ? dim(` (${skipped} skipped)`) : "") +
      (inconclusiveCount ? yellow(` (${inconclusiveCount} inconclusive)`) : "") +
      (stalledRuns > inconclusiveCount ? yellow(` (${stalledRuns} inconclusive run(s))`) : ""),
  );

  console.log(dim(`  ${spentText(spentOn(outcomes.flatMap((o) => o.perRun)))}`));

  // The console output scrolls away; the report is what survives the run.
  const path = writeReport(
    buildReport(outcomes, {
      provider: MODEL.provider,
      model: MODEL.name,
      fast: FAST_MODE,
      askOwner: ASK_OWNER,
      // Recorded only when it actually shaped the run. A report whose inputs came from an
      // unrecorded model is not reproducible.
      simulator: selected.some((c) => c.user)
        ? {
            provider: SIMULATOR_MODEL.provider,
            model: SIMULATOR_MODEL.name,
          }
        : undefined,
    }),
  );
  if (path) console.log(dim(`  report: ${path}`));
  console.log();

  process.exit(failed.length > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
