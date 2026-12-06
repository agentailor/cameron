import { ANNOUNCED_TOOL_NAMES, isGatedTool } from "@/lib/agent/gatedTools";
import { toWriteRecordView, describeWrite, failureOf } from "@/lib/tasks/writes";
import type { RunWithSummary } from "@/lib/repositories/taskRepository";
import type {
  ActivityAmount,
  ActivityRun,
  ActivitySource,
  ActivityWrite,
  ActivityWriteRow,
} from "@/types/activity";
import type { WriteAllowance } from "@/types/writeRecord";

/** Pure projections for `GET /api/activity`. See docs/TASKS.md and docs/UI.md. */

/**
 * Only a write that changed something is listed. A gated call that was refused or failed
 * (`validation_required`, `stale`, `tool_failed`, `ok: false`) is recorded but did nothing.
 * The repository's SQL filter mirrors this; a test keeps them describing the same results.
 */
export const succeeded = (result: unknown): boolean => failureOf(result) === null;

/**
 * "Only changes to my data": the writes (the memory tools included, they change what Cameron
 * keeps), and no runs: a run is something that happened, not something that changed.
 */
export type ActivityFilter = { source: ActivitySource; changesOnly: boolean };

export function wantsRuns(filter: ActivityFilter): boolean {
  return !filter.changesOnly;
}

/** Which write origins, and run kinds, a source filter keeps. */
export function originsOf(source: ActivitySource): ("chat" | "task" | "email")[] {
  return source === "all" ? ["chat", "task", "email"] : [source];
}

export function runKindsOf(source: ActivitySource): ("task" | "channel")[] {
  if (source === "all") return ["task", "channel"];
  if (source === "task") return ["task"];
  if (source === "email") return ["channel"];
  return [];
}

/** The filter from a query string; anything unknown is the default. */
export function parseFilter(params: URLSearchParams): ActivityFilter {
  const source = params.get("source");
  return {
    source: source === "chat" || source === "task" || source === "email" ? source : "all",
    changesOnly: params.get("changes") === "true",
  };
}

/** A run's name: its task, or "<channel> message" for a message on the email channel. */
const titleOf = (source: "task" | "channel", taskName: string) =>
  source === "channel" ? `${taskName} message` : taskName;

const AMOUNT_TOOLS = new Set(["log_expense", "log_from_document"]);

/** The amount a logged write names in its own result; null when the record doesn't honestly have one. */
export function amountOf(tool: string, result: unknown): ActivityAmount | null {
  if (!AMOUNT_TOOLS.has(tool) || !succeeded(result)) return null;
  const r = (result && typeof result === "object" ? result : {}) as Record<string, unknown>;
  const raw = typeof r.amount === "string" ? Number(r.amount) : r.amount;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw === 0) return null;
  if (typeof r.currency !== "string" || !/^[A-Za-z]{3}$/.test(r.currency)) return null;
  // `log_from_document` is always an expense.
  const income = tool === "log_expense" && r.type === "income";
  return {
    value: Math.abs(raw),
    currency: r.currency.toUpperCase(),
    direction: income ? "income" : "expense",
  };
}

/** How the write was allowed, in the owner's words. */
export const ALLOWANCE_WORDS: Record<WriteAllowance, string> = {
  approved: "you approved",
  granted: "allowed without asking",
  ungated: "no approval needed",
};

function fromOf(row: ActivityWriteRow): ActivityWrite["from"] {
  const { record, thread, run } = row;
  if (record.origin === "chat") {
    if (!record.threadId || !thread) return { label: "a chat that was deleted", href: null };
    return { label: `chat “${thread.title}”`, href: `/thread/${record.threadId}` };
  }
  if (!record.runId || !run) return { label: "a run that was deleted", href: null };
  return {
    label:
      run.sourceKind === "channel"
        ? `an ${titleOf("channel", run.taskName)}`
        : `task “${run.taskName}”`,
    href: `/tasks/runs/${record.runId}`,
  };
}

export function toActivityWrite(row: ActivityWriteRow): ActivityWrite {
  const { record } = row;
  const view = toWriteRecordView(record);
  return {
    kind: "write",
    id: record.id,
    at: record.createdAt.toISOString(),
    origin: record.origin,
    tool: record.tool,
    summary: describeWrite(record.tool, record.args, record.result, { amount: false }),
    amount: amountOf(record.tool, record.result),
    allowance: record.allowance,
    external:
      !isGatedTool(record.tool) &&
      !(ANNOUNCED_TOOL_NAMES as readonly string[]).includes(record.tool),
    from: fromOf(row),
    undo: view.undo,
    undoneAt: view.undoneAt,
  };
}

export function toActivityRun({ run, summary }: RunWithSummary): ActivityRun {
  return {
    kind: "run",
    id: run.id,
    at: run.startedAt.toISOString(),
    source: run.sourceKind,
    title: titleOf(run.sourceKind, run.taskName),
    status: run.status,
    pauseReason: run.pauseReason ?? null,
    error: run.error ?? null,
    summary,
    href: `/tasks/runs/${run.id}`,
  };
}
