/** The `/api/tasks` wire shapes. Type imports only, so client components can use them. */
import type { UsageTotals } from "@/types/usage";
import type { MessageResponse } from "./message";
import type { ModelRef } from "./model";
import type { WriteRecordView } from "./writeRecord";

export interface TaskView {
  name: string;
  description: string;
  schedule: string;
  /** The zone the schedule is read in. */
  timezone: string;
  enabled: boolean;
  /** Next occurrence, ISO; null while the task is off. */
  nextRunAt: string | null;
  /** The owner's overrides for this task; null uses the global value. */
  limits: { timeoutMinutes: number | null; maxRetries: number | null };
  /** Tools the owner lets this task run without approval. */
  grantedTools: string[];
  /** The tools the task declares (`tools`), offered as suggested grants; a hint only. */
  suggestedGrants: string[];
  /** Email the run's summary when it finishes (if email is on). */
  emailSummary: boolean;
  /** A file shipped with Cameron (shown as Recommended), or one of the owner's own. */
  origin: "built-in" | "own";
  /** How many runs the task has: what deleting it removes. */
  runCount: number;
  /** A shipped task the owner has turned on at some point: it lists with their own. */
  joined: boolean;
  /** What a shipped task's declared tools still need (a server off, signed out, missing). */
  needs: string[];
}

/** `GET /api/tasks/{name}/grants`: every tool the task could be granted. */
export interface GrantsView {
  task: string;
  /** Cameron's own writes. `risk` is null for one that can never be granted. */
  builtIn: {
    tool: string;
    risk: "adds" | "changes" | "bulk" | null;
    grantable: boolean;
    granted: boolean;
    suggested: boolean;
  }[];
  /** Each enabled server's tools, from its stored catalog. */
  servers: {
    server: string;
    tools: {
      tool: string;
      name: string;
      /** The server's own readOnlyHint (a claim), or null when it says nothing. */
      readOnly: boolean | null;
      granted: boolean;
      suggested: boolean;
    }[];
  }[];
  /** Granted or suggested tools not found now (a server off or removed). */
  missing: { tool: string; granted: boolean; suggested: boolean }[];
}

/** Global limits: what the owner set (null = default), and the defaults. */
export interface TaskLimitsView {
  set: {
    maxConcurrentRuns: number | null;
    timeoutMinutes: number | null;
    maxRetries: number | null;
  };
  defaults: { maxConcurrentRuns: number; timeoutMinutes: number; maxRetries: number };
}

export type TaskRunStatus = "running" | "paused" | "done" | "failed";

export interface TaskRunView {
  id: string;
  /** The task, or for a channel run the channel (`email`). */
  taskName: string;
  /** What started it: a task, or a message on a channel. */
  source: "task" | "channel";
  /** For a channel run, when the message arrived. */
  slot: string;
  trigger: "schedule" | "manual" | "message";
  status: TaskRunStatus;
  /** Attempts used: retries and recoveries after a crash add one. */
  attempts: number;
  pauseReason: string | null;
  error: string | null;
  /** The thread the run wrote to. */
  threadId: string | null;
  startedAt: string;
  finishedAt: string | null;
}

/** `GET /api/tasks/runs/{id}`: one run's record, and what it waits on. */
export interface TaskRunDetail {
  run: TaskRunView;
  /** Null when the task is gone (its file removed, or the owner deleted it). */
  task: { name: string; description: string } | null;
  /** The tools this run may use without asking, fixed when it started; null before then. */
  grantedTools: string[] | null;
  /** The models it ran on, in order; empty when none was recorded. */
  models: ModelRef[];
  /** Its tokens and cost so far; null before its first model call. */
  usage: UsageTotals | null;
  /** Tools a paused task run's approval cards may offer to always allow; empty otherwise. */
  alwaysAllowable: string[];
  /** The run's last agent message with text: its report, or what it stopped on. */
  summary: string | null;
  /** Why the run's last turn failed, as saved on its thread. */
  lastError: { code: string; message: string; detail: string; at?: string } | null;
  /** The thread, as the chat would load it (pending calls and questions marked). */
  messages: MessageResponse[];
  /** Every gated call the run made, granted or approved, in the order they ran. */
  writes: WriteRecordView[];
  /** When the owner deleted the transcript; null while it has one. */
  threadDeletedAt: string | null;
}

export interface TasksResponse {
  tasks: TaskView[];
  runs: TaskRunView[];
  limits: TaskLimitsView;
  /** How many tasks of their own an owner may have. */
  maxOwnTasks: number;
}
