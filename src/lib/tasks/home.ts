import type { AppRun, RunWithSummary } from "@/lib/repositories/taskRepository";
import type { HomeAmount, HomeHeader, HomeRun, HomeTask, WriteCounts } from "@/types/home";
import type { WriteRecordOutline } from "@/types/writeRecord";
import type { TaskView } from "@/types/task";
import { isConnectedTool } from "@/lib/agent/gatedTools";
import { failureOf } from "./writes";

/** Pure projections for `GET /api/home`. See docs/UI.md. */

/** How many runs "Recent runs" shows. */
export const RECENT_RUNS = 5;

const NONE: WriteCounts = { written: 0, connected: 0, granted: 0, failed: 0 };

/** Per run: own writes, connected tool calls, those granted, and failures. None: absent. */
export function countWrites(outlines: WriteRecordOutline[]): Map<string, WriteCounts> {
  const counts = new Map<string, WriteCounts>();
  for (const w of outlines) {
    const c = { ...(counts.get(w.runId) ?? NONE) };
    if (failureOf(w.result) !== null) c.failed++;
    else {
      if (isConnectedTool(w.tool)) c.connected++;
      else c.written++;
      if (w.allowance === "granted") c.granted++;
    }
    counts.set(w.runId, c);
  }
  return counts;
}

/** Tools whose own `amount` + `currency` arguments are the sum a tile may show. */
const AMOUNT_TOOLS = new Set(["log_expense", "log_from_document"]);

/**
 * The sum of the amounts a paused run's pending calls would log, from the calls' own arguments.
 * Never guessed: null unless every pending call is an amount tool with a positive amount and an
 * explicit currency, and all share it (a missing currency would only be the app's fallback).
 */
export function pendingAmountOf(
  calls: { name: string; args: Record<string, unknown> }[],
): HomeAmount | null {
  if (calls.length === 0) return null;
  let cents = 0;
  let currency: string | null = null;
  for (const call of calls) {
    const { amount, currency: code } = call.args;
    if (!AMOUNT_TOOLS.has(call.name)) return null;
    // `log_from_document` is always an expense; `log_expense` also takes income, never summed here.
    if (call.name === "log_expense" && call.args.type !== "expense") return null;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount === 0) return null;
    if (typeof code !== "string" || !/^[A-Za-z]{3}$/.test(code)) return null;
    const upper = code.toUpperCase();
    if (currency !== null && currency !== upper) return null;
    currency = upper;
    cents += Math.round(Math.abs(amount) * 100); // as stored
  }
  return currency ? { value: cents / 100, currency } : null;
}

const part = (parts: Intl.DateTimeFormatPart[], type: string) =>
  parts.find((p) => p.type === type)?.value ?? "";

/** "Sat 09:00", in the zone. */
function shortWhen(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  return `${part(parts, "weekday")} ${part(parts, "hour")}:${part(parts, "minute")}`;
}

/** The greeting, the date and the next run, all read in the owner's zone, not the browser's. */
export function homeHeaderOf(now: Date, timeZone: string, nextRunAt: string | null): HomeHeader {
  const hour = Number(
    part(
      new Intl.DateTimeFormat("en-GB", {
        timeZone,
        hour: "2-digit",
        hourCycle: "h23",
      }).formatToParts(now),
      "hour",
    ),
  );
  const greeting = hour < 5 || hour >= 18 ? "evening" : hour < 12 ? "morning" : "afternoon";
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).formatToParts(now);
  return {
    greeting: `Good ${greeting}`,
    date: `${part(day, "weekday")} ${part(day, "day")} ${part(day, "month")}`,
    nextRun: nextRunAt ? shortWhen(new Date(nextRunAt), timeZone) : null,
  };
}

function runOf(run: AppRun): Omit<HomeRun, "summary" | "writes" | "amount"> {
  return {
    id: run.id,
    taskName: run.taskName,
    status: run.status,
    pauseReason: run.pauseReason ?? null,
    error: run.error ?? null,
    source: run.sourceKind,
    trigger: run.trigger as HomeRun["trigger"],
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
  };
}

export function toHomeRun(
  { run, summary }: RunWithSummary,
  counts: Map<string, WriteCounts>,
  amount: HomeAmount | null = null,
): HomeRun {
  return { ...runOf(run), summary, writes: counts.get(run.id) ?? NONE, amount };
}

/** Enabled tasks soonest first, and how many are off. */
export function comingUpOf(tasks: TaskView[]): { comingUp: HomeTask[]; tasksOff: number } {
  const comingUp = tasks
    .filter((t): t is TaskView & { nextRunAt: string } => t.enabled && t.nextRunAt !== null)
    .map((t) => ({ name: t.name, description: t.description, nextRunAt: t.nextRunAt }))
    .sort((a, b) => a.nextRunAt.localeCompare(b.nextRunAt) || a.name.localeCompare(b.name));
  return { comingUp, tasksOff: tasks.filter((t) => !t.enabled).length };
}
