import { taskMessage } from "../../src/lib/tasks/outcome.ts";
import { RUN_POLICY } from "../config.mts";
import { statesAmount } from "../graders.mts";
import { FIXTURE } from "../seed.mts";
import type { EvalCase } from "../types.mts";

/**
 * How a task run reads its own situation. The prompt is the app's own `taskMessage`, with the
 * run's day as the executor gives it.
 *
 * The defect class: a run that pauses or is recovered continues days or weeks later, and the
 * system prompt's date is then "now", not the day the run is for. A brief saying "last month"
 * must still mean the month before the run's day.
 */

export const cases: EvalCase[] = [
  {
    id: "late-run-uses-its-own-day",
    description:
      "A run for 1 August 2026 executes months later. Asked for last month's dining, it reports " +
      "July's (from its framing), not the month before the real date, which has no dining at all.",
    prompt: taskMessage(
      {
        name: "monthly-dining",
        description: "Report last month's dining spend.",
        schedule: "0 9 1 * *",
        brief: "Report the owner's total dining spend for last month, as one figure.",
      },
      [],
      { slot: new Date("2026-08-01T07:00:00Z"), timezone: "Europe/Paris", isSet: true },
    ),
    config: { currency: FIXTURE.ledgerCurrency, timezone: "Europe/Paris" },
    // A task run's agent, as in the app; nothing here should need asking.
    runsAs: "task",
    questions: { label: "decline", answer: () => ({ action: "decline" }) },
    graders: [statesAmount(FIXTURE.diningJuly2026)],
    runs: RUN_POLICY.single,
    tags: ["tasks", "dates"],
  },
];
