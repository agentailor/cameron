/** Browser-side access to `/api/tasks` and `/api/home`. */
import type {
  GrantsView,
  TaskLimitsView,
  TaskRunDetail,
  TaskRunView,
  TasksResponse,
  TaskView,
} from "@/types/task";
import type { DecisionInput } from "@/types/message";
import type { WriteRecordView } from "@/types/writeRecord";
import type { HomeResponse } from "@/types/home";
import type { ElicitationAnswers } from "@/lib/mcp/elicitation";
import type { QuestionAnswers } from "@/lib/questions/ownerQuestion";

export const TASKS_QUERY_KEY = ["tasks"] as const;

// Under TASKS_QUERY_KEY, so whatever refreshes the tasks (Run now, a resume) refreshes Home too.
export const HOME_QUERY_KEY = [...TASKS_QUERY_KEY, "home"] as const;

/** Home and the header's needs-you count. */
export async function fetchHome(): Promise<HomeResponse> {
  const res = await fetch("/api/home");
  if (!res.ok) throw new Error("Failed to load home");
  return res.json();
}

export async function fetchTasks(): Promise<TasksResponse> {
  const res = await fetch("/api/tasks");
  if (!res.ok) throw new Error("Failed to load tasks");
  return res.json();
}

export type SaveResult<T> = { ok: true; value: T } | { ok: false; error: string };

async function send<T>(url: string, method: string, body?: unknown): Promise<SaveResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      ...(body !== undefined
        ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
        : {}),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, value: json as T };
    return { ok: false, error: json.message ?? json.error ?? "Something went wrong." };
  } catch {
    return { ok: false, error: "Couldn't reach Cameron." };
  }
}

/** Turn a task on or off, its summary email on or off, or set / clear its own limits. */
export function updateTask(
  name: string,
  body: {
    enabled?: boolean;
    emailSummary?: boolean;
    timeoutMinutes?: number | string | null;
    maxRetries?: number | string | null;
  },
) {
  return send<TaskView>(`/api/tasks/${encodeURIComponent(name)}`, "PUT", body);
}

export function runTaskNow(name: string) {
  return send<TaskRunView>(`/api/tasks/${encodeURIComponent(name)}/run`, "POST");
}

/** Values as typed: the server validates them and returns a readable message. */
export function saveTaskLimits(body: {
  maxConcurrentRuns?: number | string | null;
  timeoutMinutes?: number | string | null;
  maxRetries?: number | string | null;
}) {
  return send<TaskLimitsView>("/api/tasks", "PUT", body);
}

export const grantsQueryKey = (name: string) => ["tasks", name, "grants"] as const;

export async function fetchGrants(name: string): Promise<GrantsView> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(name)}/grants`);
  if (!res.ok) throw new Error("Failed to load grants");
  return res.json();
}

/** Replace the task's grants with exactly these tools. */
export function saveGrants(name: string, tools: string[]) {
  return send<GrantsView>(`/api/tasks/${encodeURIComponent(name)}/grants`, "PUT", { tools });
}

export const runQueryKey = (id: string) => ["tasks", "runs", id] as const;

export async function fetchRun(id: string): Promise<TaskRunDetail | null> {
  const res = await fetch(`/api/tasks/runs/${encodeURIComponent(id)}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Failed to load the run");
  return res.json();
}

/** Resume a paused run on the server: every pending decision, or every answer. */
export function resumeRun(
  id: string,
  body:
    | { decisions: Record<string, DecisionInput>; alwaysAllow?: string[] }
    | { answers?: ElicitationAnswers; questions?: QuestionAnswers },
) {
  return send<{ status: "running" }>(
    `/api/tasks/runs/${encodeURIComponent(id)}/resume`,
    "POST",
    body,
  );
}

/** The owner's undo of one write the run made; refused with a message, deleting nothing. */
export function undoRunWrite(runId: string, writeId: string) {
  return send<WriteRecordView>(
    `/api/tasks/runs/${encodeURIComponent(runId)}/writes/${encodeURIComponent(writeId)}/undo`,
    "POST",
  );
}

/** Delete a finished run's transcript; the run's record and writes stay. */
export function deleteRunThread(runId: string) {
  return send<{ success: true }>(`/api/tasks/runs/${encodeURIComponent(runId)}/thread`, "DELETE");
}

/** One of the owner's tasks in full, with the version an edit sends back. */
export interface OwnTaskDefinition {
  name: string;
  description: string;
  schedule: string;
  timezone: string | null;
  tools: string[];
  brief: string;
  version: string;
}

export function fetchTaskDefinition(name: string) {
  return send<OwnTaskDefinition>(`/api/tasks/${encodeURIComponent(name)}/definition`, "GET");
}

export type TaskEditResult =
  | { ok: true; removedGrants: string[] }
  | { ok: false; error: string; problems: { field: string; message: string }[] };

/** The page's edit: the description and the brief. */
export async function editTaskText(
  name: string,
  body: { description: string; brief: string; version: string },
): Promise<TaskEditResult> {
  try {
    const res = await fetch(`/api/tasks/${encodeURIComponent(name)}/definition`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, removedGrants: json.removedGrants ?? [] };
    return {
      ok: false,
      error: json.message ?? "Something went wrong.",
      problems: Array.isArray(json.problems) ? json.problems : [],
    };
  } catch {
    return { ok: false, error: "Couldn't reach Cameron.", problems: [] };
  }
}

export type TaskDeleteResult =
  | { ok: true }
  | { ok: false; error: string; openRunId: string | null };

export async function deleteTask(name: string): Promise<TaskDeleteResult> {
  try {
    const res = await fetch(`/api/tasks/${encodeURIComponent(name)}`, { method: "DELETE" });
    const json = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true };
    return {
      ok: false,
      error: json.message ?? "Something went wrong.",
      openRunId: typeof json.runId === "string" ? json.runId : null,
    };
  } catch {
    return { ok: false, error: "Couldn't reach Cameron.", openRunId: null };
  }
}

/** The owner's undo of any recorded write, by id (Activity). Refused with a message, deleting nothing. */
export function undoWriteById(writeId: string) {
  return send<WriteRecordView>(`/api/writes/${encodeURIComponent(writeId)}/undo`, "POST");
}

/** Remove one record from Activity. Only the record: what it wrote stays. */
export function removeWriteRecord(writeId: string) {
  return send<{ success: true }>(`/api/writes/${encodeURIComponent(writeId)}`, "DELETE");
}
