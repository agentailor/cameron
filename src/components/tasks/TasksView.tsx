"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Mail, Pencil, Play, SlidersHorizontal, Trash2 } from "lucide-react";
import {
  TASKS_QUERY_KEY,
  fetchTasks,
  runTaskNow,
  saveTaskLimits,
  updateTask,
} from "@/lib/tasks/client";
import { linkButton, secondaryButton } from "@/components/connections/styles";
import { primaryButton } from "@/components/ui/formStyles";
import {
  DecisionTile,
  WaitingHeading,
  decisionButton,
  quietDecisionButton,
} from "@/components/ui/approvalCard";
import {
  Panel,
  RUN_STATUS,
  Status,
  StatusDot,
  columnLabel,
  panelBlock,
  panelRow,
  tagClass,
} from "@/components/ui/panel";
import { runTitle, triggerLabel } from "@/lib/tasks/runSource";
import type { TaskLimitsView, TaskRunView, TaskView } from "@/types/task";
import { LimitInputs, toRequest, useDrafts } from "./LimitInputs";
import { TaskGrants } from "./TaskGrants";
import { DeleteOwnTask, OwnTaskEditor } from "./OwnTaskEditor";
import { runHref, runNotice } from "./runNotice";

/** The global value, else the default: what a task inherits when it sets nothing. */
function inheritedOf(limits: TaskLimitsView, field: "timeoutMinutes" | "maxRetries"): number {
  return limits.set[field] ?? limits.defaults[field];
}

const retries = (n: number) => (n === 1 ? "1 retry" : `${n} retries`);

const smallButton = `${secondaryButton} bg-card h-8 px-2.5 py-0 text-xs`;

/** A task's own timeout and retries; empty inherits the value for all tasks. */
const TaskLimitsEditor = ({
  task,
  limits,
  onDone,
}: {
  task: TaskView;
  limits: TaskLimitsView;
  onDone: () => void;
}) => {
  const queryClient = useQueryClient();
  const { drafts, set } = useDrafts(task.limits);
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({
    busy: false,
    error: null,
  });

  async function save() {
    setState({ busy: true, error: null });
    const result = await updateTask(task.name, toRequest(["timeoutMinutes", "maxRetries"], drafts));
    if (!result.ok) return setState({ busy: false, error: result.error });
    await queryClient.invalidateQueries({ queryKey: TASKS_QUERY_KEY });
    onDone();
  }

  return (
    <div className="border-border/70 mt-3 space-y-3 border-t pt-3">
      <LimitInputs
        idPrefix={task.name}
        drafts={drafts}
        onChange={set}
        inputs={[
          {
            field: "timeoutMinutes",
            label: "Timeout, minutes",
            inherited: `${inheritedOf(limits, "timeoutMinutes")} (all tasks)`,
          },
          {
            field: "maxRetries",
            label: "Retries",
            inherited: `${inheritedOf(limits, "maxRetries")} (all tasks)`,
          },
        ]}
      />
      <div className="flex items-center gap-2">
        <button type="button" onClick={save} disabled={state.busy} className={smallButton}>
          {state.busy ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={onDone} className={linkButton}>
          cancel
        </button>
        {state.error && <span className="text-destructive text-xs">{state.error}</span>}
      </div>
    </div>
  );
};

/** Limits for every task: how many run at once, and the timeout and retries a task inherits. */
const GlobalLimits = ({ limits }: { limits: TaskLimitsView }) => {
  const queryClient = useQueryClient();
  const { drafts, set } = useDrafts(limits.set);
  const [state, setState] = useState<{ busy: boolean; message: string | null; error: boolean }>({
    busy: false,
    message: null,
    error: false,
  });

  async function save() {
    setState({ busy: true, message: null, error: false });
    const result = await saveTaskLimits(
      toRequest(["maxConcurrentRuns", "timeoutMinutes", "maxRetries"], drafts),
    );
    if (!result.ok) return setState({ busy: false, message: result.error, error: true });
    await queryClient.invalidateQueries({ queryKey: TASKS_QUERY_KEY });
    setState({ busy: false, message: "Saved. Applies from the next run.", error: false });
  }

  return (
    <Panel
      id="limits"
      label="Limits"
      aside="all tasks, unless a task sets its own"
      note="A run past its timeout is stopped. Retries are for errors that may pass, like a provider being briefly down. Leave a field empty for the default."
    >
      <div className={`${panelBlock} space-y-3`}>
        <LimitInputs
          idPrefix="global"
          drafts={drafts}
          onChange={set}
          inputs={[
            {
              field: "maxConcurrentRuns",
              label: "Runs at once",
              inherited: `${limits.defaults.maxConcurrentRuns} (default)`,
            },
            {
              field: "timeoutMinutes",
              label: "Timeout, minutes",
              inherited: `${limits.defaults.timeoutMinutes} (default)`,
            },
            {
              field: "maxRetries",
              label: "Retries",
              inherited: `${limits.defaults.maxRetries} (default)`,
            },
          ]}
        />
        <div className="flex items-center gap-3">
          <button type="button" onClick={save} disabled={state.busy} className={primaryButton}>
            {state.busy ? "Saving…" : "Save"}
          </button>
          {state.message && (
            <span
              className={state.error ? "text-destructive text-xs" : "text-muted-foreground text-xs"}
            >
              {state.message}
            </span>
          )}
        </div>
      </div>
    </Panel>
  );
};

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

const RunStatus = ({ run }: { run: TaskRunView }) => {
  const { tone, label } = RUN_STATUS[run.status];
  return <Status tone={tone}>{label}</Status>;
};

const pauseNote = (run: TaskRunView) =>
  run.pauseReason === "question"
    ? "Cameron has a question for you"
    : run.pauseReason === "server_request"
      ? "a connected server is asking for your permission"
      : run.pauseReason === "approval"
        ? "an action needs your approval"
        : "waiting for you";

/** Runs paused on the owner (an approval, or a question): the one thing needing them. */
const WaitingForYou = ({ runs }: { runs: TaskRunView[] }) => {
  if (runs.length === 0) return null;
  return (
    <section aria-labelledby="waiting-label" className="flex flex-col gap-2">
      <WaitingHeading id="waiting-label" label="Waiting for you" count={runs.length} />
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {runs.map((run, i) => (
          <DecisionTile
            key={run.id}
            kind={
              run.pauseReason === "approval"
                ? "approve"
                : run.pauseReason === "question" || run.pauseReason === "server_request"
                  ? "answer"
                  : "review"
            }
            title={runTitle(run)}
            meta={`${pauseNote(run)} · started ${when(run.startedAt)}`}
            action={
              <Link
                href={runHref(run.id)}
                aria-label={`Review: ${runTitle(run)}`}
                className={i === 0 ? decisionButton : quietDecisionButton}
              >
                Review
              </Link>
            }
          />
        ))}
      </ul>
    </section>
  );
};

/** Run now's answer, where the click happened: started, then where the run ended up. */
const StartedRun = ({ run }: { run: TaskRunView }) => {
  const notice = runNotice(run);
  return (
    <p
      role="status"
      className={`mt-2 flex flex-wrap items-center gap-x-2 text-xs ${
        run.status === "failed" ? "text-destructive" : "text-muted-foreground"
      }`}
    >
      {notice.pending && <Loader2 className="h-3 w-3 animate-spin" />}
      <span className="break-words">{notice.text}</span>
      {notice.link && (
        <Link
          href={notice.link.href}
          className="text-foreground underline underline-offset-2 hover:no-underline"
        >
          {notice.link.label}
        </Link>
      )}
    </p>
  );
};

const TaskItem = ({
  task,
  lastRun,
  waiting,
  limits,
}: {
  task: TaskView;
  lastRun?: TaskRunView;
  waiting: TaskRunView[];
  limits: TaskLimitsView;
}) => {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<"toggle" | "run" | "email" | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // The run Run now started, followed through the polled list until it settles.
  const [started, setStarted] = useState<TaskRunView | null>(null);
  const [editing, setEditing] = useState(false);
  // Your own tasks only: editing the text, or confirming a delete.
  const [own, setOwn] = useState<"edit" | "delete" | null>(null);
  const timeout = task.limits.timeoutMinutes ?? inheritedOf(limits, "timeoutMinutes");
  const maxRetries = task.limits.maxRetries ?? inheritedOf(limits, "maxRetries");
  const ownLimits = task.limits.timeoutMinutes !== null || task.limits.maxRetries !== null;
  const firstWaiting = waiting[0];

  async function act(kind: "toggle" | "run" | "email") {
    setBusy(kind);
    setFailed(null);
    if (kind === "run") setStarted(null);
    const result =
      kind === "toggle"
        ? await updateTask(task.name, { enabled: !task.enabled })
        : kind === "email"
          ? await updateTask(task.name, { emailSummary: !task.emailSummary })
          : await runTaskNow(task.name);
    if (!result.ok) setFailed(result.error);
    else if (kind === "run") setStarted(result.value as TaskRunView);
    await queryClient.invalidateQueries({ queryKey: TASKS_QUERY_KEY });
    setBusy(null);
  }

  return (
    <li id={`task-${task.name}`} className={`${panelRow} scroll-mt-16`}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2.5">
        <div className="min-w-0 flex-[999_1_380px]">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="text-foreground text-sm font-medium">{task.name}</span>
            {firstWaiting && (
              <Link href={runHref(firstWaiting.id)} className={tagClass("waiting")}>
                <StatusDot tone="waiting" />
                {waiting.length} waiting
              </Link>
            )}
          </div>
          <p className="text-foreground/80 mt-1 text-[13px] leading-relaxed">{task.description}</p>
          <div className="text-muted-foreground mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs">
            <span className={`${tagClass()} font-mono`}>{task.schedule}</span>
            <span>{task.timezone}</span>
            <span>{task.nextRunAt ? `next ${when(task.nextRunAt)}` : "off: only Run now"}</span>
            {lastRun && (
              <span className="inline-flex items-center gap-1.5">
                last
                <Link
                  href={runHref(lastRun.id)}
                  className="hover:text-foreground inline-flex items-center gap-1.5 underline-offset-2 hover:underline"
                >
                  <RunStatus run={lastRun} />
                  {when(lastRun.startedAt)}
                </Link>
              </span>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
            <button
              type="button"
              onClick={() => setEditing((e) => !e)}
              aria-expanded={editing}
              className={linkButton}
            >
              <SlidersHorizontal className="h-3 w-3" />
              {timeout} min · {retries(maxRetries)}
              {ownLimits ? "" : " (all tasks)"}
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={task.emailSummary}
              aria-label={`Email ${task.name}'s summary`}
              onClick={() => act("email")}
              disabled={busy !== null}
              className={linkButton}
              title="Email this task's summary when a run finishes (needs email on, in Setup)"
            >
              <Mail className="h-3 w-3" />
              summary by email: {task.emailSummary ? "on" : "off"}
            </button>
            {task.origin === "own" && (
              <>
                <button
                  type="button"
                  onClick={() => setOwn((m) => (m === "edit" ? null : "edit"))}
                  aria-expanded={own === "edit"}
                  className={linkButton}
                >
                  <Pencil className="h-3 w-3" />
                  edit
                </button>
                <button
                  type="button"
                  onClick={() => setOwn((m) => (m === "delete" ? null : "delete"))}
                  aria-expanded={own === "delete"}
                  className={linkButton}
                >
                  <Trash2 className="h-3 w-3" />
                  delete
                </button>
              </>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => act("run")}
            disabled={busy !== null}
            className={smallButton}
          >
            {busy === "run" ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Play className="h-3 w-3" fill="currentColor" />
            )}
            Run now
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={task.enabled}
            aria-label={`${task.enabled ? "Turn off" : "Turn on"} ${task.name}`}
            onClick={() => act("toggle")}
            disabled={busy !== null}
            className={`focus-visible:ring-brand relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-60 ${
              task.enabled ? "bg-foreground" : "bg-border"
            }`}
          >
            <span
              className={`bg-card block h-4 w-4 rounded-full transition-transform ${
                task.enabled ? "translate-x-[18px]" : "translate-x-0.5"
              }`}
            />
          </button>
          <span className="text-muted-foreground w-5 font-mono text-[11px]">
            {task.enabled ? "on" : "off"}
          </span>
        </div>
      </div>
      {failed && <p className="text-destructive mt-2 text-xs">{failed}</p>}
      {started && <StartedRun run={lastRun?.id === started.id ? lastRun : started} />}
      {editing && <TaskLimitsEditor task={task} limits={limits} onDone={() => setEditing(false)} />}
      {own === "edit" && <OwnTaskEditor task={task} onDone={() => setOwn(null)} />}
      {own === "delete" && <DeleteOwnTask task={task} onDone={() => setOwn(null)} />}
      <TaskGrants task={task} />
    </li>
  );
};

const th = columnLabel;

const AllRuns = ({ runs }: { runs: TaskRunView[] }) => {
  if (runs.length === 0) return null;
  return (
    <Panel id="runs" label="All runs" aside={`latest ${runs.length}`}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-[13px]">
          <thead>
            <tr>
              <th className={th}>When</th>
              <th className={th}>Task</th>
              <th className={th}>Status</th>
              <th className={th}>How</th>
              <th className={th}>
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {runs.map((run) => (
              <tr
                key={run.id}
                className="border-border hover:bg-surface-warm border-t align-top transition-colors"
              >
                <td className="text-foreground/80 px-3.5 py-2.5 font-mono text-xs whitespace-nowrap">
                  {when(run.startedAt)}
                </td>
                <td className="px-3.5 py-2.5 text-[13px]">
                  {runTitle(run)}
                  {run.error && (
                    <p className="text-destructive mt-1 max-w-md font-sans text-[11px] break-words whitespace-normal">
                      {run.error}
                    </p>
                  )}
                </td>
                <td className="px-3.5 py-2.5">
                  <RunStatus run={run} />
                </td>
                <td className="text-muted-foreground px-3.5 py-2.5 text-xs whitespace-nowrap">
                  {triggerLabel(run)}
                  {run.attempts > 1 ? ` · attempt ${run.attempts}` : ""}
                </td>
                <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                  <Link
                    href={runHref(run.id)}
                    className="text-muted-foreground hover:text-foreground text-xs"
                  >
                    {run.status === "paused" ? "review →" : "open →"}
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
};

export const TasksView = () => {
  const { data, isPending, isError } = useQuery({
    queryKey: TASKS_QUERY_KEY,
    queryFn: fetchTasks,
    // Runs finish in the background; poll while one is still going.
    refetchInterval: (query) =>
      query.state.data?.runs.some((r) => r.status === "running") ? 3000 : false,
  });

  if (isPending) return <p className="text-muted-foreground text-sm">Loading…</p>;
  if (isError) return <p className="text-destructive text-sm">Couldn&apos;t load tasks.</p>;

  const lastRun = new Map<string, TaskRunView>();
  // A channel run is named after its channel, never a task: keep it out of the per-task views.
  const taskRuns = data.runs.filter((r) => r.source === "task");
  for (const run of taskRuns) if (!lastRun.has(run.taskName)) lastRun.set(run.taskName, run);
  const paused = data.runs.filter((r) => r.status === "paused");
  const yours = data.tasks.filter((t) => t.origin === "own");
  const builtIn = data.tasks.filter((t) => t.origin === "built-in");
  const item = (t: TaskView) => (
    <TaskItem
      key={t.name}
      task={t}
      lastRun={lastRun.get(t.name)}
      waiting={paused.filter((r) => r.source === "task" && r.taskName === t.name)}
      limits={data.limits}
    />
  );

  return (
    <>
      <WaitingForYou runs={paused} />
      <Panel
        id="your-tasks"
        label="Your tasks"
        aside={`${yours.length} of ${data.maxOwnTasks}`}
        note={
          <>
            To create a task, or change its schedule, time zone or tools,{" "}
            <Link href="/" className="text-foreground underline underline-offset-2">
              ask Cameron in chat
            </Link>
            : it checks them and shows the next runs. The description and the brief can be edited
            here.
          </>
        }
      >
        {yours.length === 0 ? (
          <p className="text-muted-foreground px-3.5 py-3 text-sm leading-relaxed">
            No tasks of your own yet. Ask Cameron in chat to create one: say what it should do and
            when.
          </p>
        ) : (
          <ul>{yours.map(item)}</ul>
        )}
      </Panel>
      <Panel
        id="tasks"
        label="Built-in tasks"
        aside={`${builtIn.length} built-in`}
        note={
          <>
            A built-in task is a file, <code className="font-mono">tasks/&lt;name&gt;/TASK.md</code>
            , read when Cameron starts. Each run gets its own conversation.
          </>
        }
      >
        {builtIn.length === 0 ? (
          <p className="text-muted-foreground px-3.5 py-3 text-sm leading-relaxed">
            No built-in tasks. Add a <code className="font-mono">tasks/&lt;name&gt;/TASK.md</code>{" "}
            file and restart Cameron.
          </p>
        ) : (
          <ul>{builtIn.map(item)}</ul>
        )}
      </Panel>
      <AllRuns runs={data.runs} />
      <GlobalLimits limits={data.limits} />
    </>
  );
};
