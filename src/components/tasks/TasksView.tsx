"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Mail, Pencil, Play, SlidersHorizontal, Trash2 } from "lucide-react";
import { TASKS_QUERY_KEY, fetchTasks, runTaskNow, updateTask } from "@/lib/tasks/client";
import { linkButton, secondaryButton } from "@/components/connections/styles";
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
  panelRow,
  tagClass,
} from "@/components/ui/panel";
import { runTitle, triggerLabel } from "@/lib/tasks/runSource";
import type { TaskLimitsView, TaskRunView, TaskView } from "@/types/task";
import { LimitInputs, toRequest, useDrafts } from "./LimitInputs";
import { TaskGrants } from "./TaskGrants";
import { DeleteOwnTask, OwnTaskEditor } from "./OwnTaskEditor";
import { runHref, runNotice } from "./runNotice";
import {
  filterCounts,
  filterTasks,
  metaLine,
  scheduleInWords,
  splitTasks,
  taskTitle,
  type TaskFilter,
} from "./taskList";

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
            <span className="text-foreground text-sm font-medium">{taskTitle(task.name)}</span>
            {task.origin === "built-in" && (
              <span className="text-muted-foreground text-xs">· recommended</span>
            )}
            {firstWaiting && (
              <Link href={runHref(firstWaiting.id)} className={tagClass("waiting")}>
                <StatusDot tone="waiting" />
                {waiting.length} waiting
              </Link>
            )}
          </div>
          <p className="text-foreground/80 mt-1 text-[13px] leading-relaxed">{task.description}</p>
          <div className="text-muted-foreground mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs">
            <span title={`${task.schedule} · ${task.timezone}`}>
              {metaLine(task, task.nextRunAt ? when(task.nextRunAt) : null)}
            </span>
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
              title="Email this task's summary when a run finishes (needs email on, in Settings)"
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
            aria-label={`${task.enabled ? "Turn off" : "Turn on"} ${taskTitle(task.name)}`}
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

const FILTERS: { id: TaskFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "on", label: "On" },
  { id: "off", label: "Off" },
];

/** A shipped task not yet turned on: a tile; turning it on moves it into Your tasks. */
const RecommendedTile = ({ task }: { task: TaskView }) => {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  async function turnOn() {
    setBusy(true);
    setFailed(null);
    const result = await updateTask(task.name, { enabled: true });
    if (!result.ok) setFailed(result.error);
    await queryClient.invalidateQueries({ queryKey: TASKS_QUERY_KEY });
    setBusy(false);
  }

  return (
    <li className="bg-surface-warm flex flex-col gap-2 rounded-lg p-4">
      <span className="text-foreground text-sm font-medium">{taskTitle(task.name)}</span>
      <p className="text-foreground/80 m-0 flex-1 text-[13px] leading-relaxed">
        {task.description}
      </p>
      <span className="text-muted-foreground text-xs">{scheduleInWords(task.schedule)}</span>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          onClick={turnOn}
          disabled={busy}
          aria-label={`Turn on ${taskTitle(task.name)}`}
          className={smallButton}
        >
          {busy ? "Turning on…" : "Turn on"}
        </button>
        {task.needs.length > 0 && (
          <span className="text-muted-foreground text-xs">Needs {task.needs.join(" and ")}</span>
        )}
      </div>
      {failed && <p className="text-destructive text-xs">{failed}</p>}
    </li>
  );
};

export const TasksView = () => {
  const [filter, setFilter] = useState<TaskFilter>("all");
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
  const { yours, recommended } = splitTasks(data.tasks);
  const counts = filterCounts(yours);
  const shown = filterTasks(yours, filter);

  return (
    <>
      <WaitingForYou runs={paused} />
      <Panel
        id="your-tasks"
        label="Your tasks"
        aside={
          <Link href="#runs" className="hover:text-foreground">
            All runs →
          </Link>
        }
        note={
          <>
            Schedule, time zone and tools change in chat; the description and brief can be edited on
            the task. Up to {data.maxOwnTasks} tasks of your own.
          </>
        }
      >
        <div role="group" aria-label="Show tasks" className="flex flex-wrap gap-1.5 px-3.5 pb-2.5">
          {FILTERS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className={`${tagClass()} cursor-pointer transition-colors ${
                filter === id ? "!bg-foreground !text-background" : "hover:bg-border"
              }`}
            >
              {label}
              <span className="font-mono text-[11px] opacity-70">{counts[id]}</span>
            </button>
          ))}
        </div>
        {shown.length === 0 ? (
          <p className="text-muted-foreground border-border border-t px-3.5 py-3 text-sm leading-relaxed">
            No tasks here. Turn on a recommended one below, or describe one in a chat.
          </p>
        ) : (
          <ul>
            {shown.map((t) => (
              <TaskItem
                key={t.name}
                task={t}
                lastRun={lastRun.get(t.name)}
                waiting={paused.filter((r) => r.source === "task" && r.taskName === t.name)}
                limits={data.limits}
              />
            ))}
          </ul>
        )}
      </Panel>
      {recommended.length > 0 && (
        <Panel
          id="recommended"
          label="Recommended"
          aside="ship with Cameron, off until you turn them on"
        >
          <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3 px-3.5 pt-1">
            {recommended.map((t) => (
              <RecommendedTile key={t.name} task={t} />
            ))}
          </ul>
        </Panel>
      )}
      <AllRuns runs={data.runs} />
    </>
  );
};
