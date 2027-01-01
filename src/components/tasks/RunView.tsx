"use client";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Loader2,
  Play,
  Trash2,
} from "lucide-react";
import {
  TASKS_QUERY_KEY,
  deleteRunThread,
  fetchRun,
  resumeRun,
  runQueryKey,
} from "@/lib/tasks/client";
import {
  buildThreadItems,
  pendingElicitationsIn,
  pendingQuestionsIn,
} from "@/services/toolActivity";
import type { ToolActivity } from "@/services/toolActivity";
import type { ElicitationResponses, PendingElicitation } from "@/lib/mcp/elicitation";
import type { OwnerAnswer, PendingQuestion } from "@/lib/questions/ownerQuestion";
import type {
  ApprovalDecision,
  ElicitationCallbacks,
  QuestionCallbacks,
  RecordedDecision,
  ToolApprovalCallbacks,
} from "@/types/message";
import type { TaskRunDetail, TaskRunView } from "@/types/task";
import { grantsHref, runKindLabel, slotLabel, triggerLabel } from "@/lib/tasks/runSource";
import MessageList from "@/components/MessageList";
import { MessageMarkdown } from "@/components/MessageMarkdown";
import { ToolActivityGroupCard } from "@/components/ToolActivityGroup";
import { ElicitationCard } from "@/components/ElicitationCard";
import { QuestionCard } from "@/components/QuestionCard";
import { PageBar, Panel, RUN_STATUS, Status, monoLabel, panelBlock } from "@/components/ui/panel";
import { WaitingHeading, decisionButton } from "@/components/ui/approvalCard";
import { RunWrites } from "./RunWrites";
import { toWireDecision } from "@/lib/agent/denyReason";
import { modelNames } from "@/lib/agent/modelMark";
import { allUnreported, costLabel, formatTokens } from "@/lib/format/usage";

/**
 * One task run: its report, what it waits on, and its transcript folded. A paused run is resumed
 * from here and the server runs the resume, so the page can close right after. See docs/TASKS.md.
 */

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

const pauseLine = (run: TaskRunView) =>
  run.pauseReason === "question"
    ? "Cameron has a question only you can answer before it goes on."
    : run.pauseReason === "server_request"
      ? "A connected server is asking you something before a call can finish."
      : run.pauseReason === "approval"
        ? "Cameron stopped before an action that needs your approval."
        : "This run is waiting for you.";

/** The gated calls and questions the run is paused on, from the marked messages. */
function pendingOf(detail: TaskRunDetail | null | undefined): {
  calls: ToolActivity[];
  questions: PendingElicitation[];
  asking: ToolActivity[];
  ownerQuestions: PendingQuestion[];
} {
  if (!detail || detail.run.status !== "paused") {
    return { calls: [], questions: [], asking: [], ownerQuestions: [] };
  }
  const activities = buildThreadItems(detail.messages).flatMap((i) =>
    i.kind === "tools" ? i.activities : [],
  );
  return {
    calls: activities.filter((a) => a.isPending && a.isGated),
    questions: pendingElicitationsIn(detail.messages),
    asking: activities.filter((a) => a.elicitation),
    ownerQuestions: pendingQuestionsIn(detail.messages),
  };
}

const Facts = ({ rows }: { rows: [string, ReactNode][] }) => (
  <dl className="border-border m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 border-t px-3.5 py-3 text-[13px]">
    {rows.map(([k, v]) => (
      <div key={k} className="contents">
        <dt className="text-muted-foreground">{k}</dt>
        <dd className="text-foreground m-0 min-w-0 break-words">{v}</dd>
      </div>
    ))}
  </dl>
);

export function RunView({ runId }: { runId: string }) {
  const queryClient = useQueryClient();
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<Record<string, RecordedDecision>>({});
  const [answers, setAnswers] = useState<Record<string, ElicitationResponses>>({});
  const [ownerAnswers, setOwnerAnswers] = useState<Record<string, OwnerAnswer>>({});
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: runQueryKey(runId),
    queryFn: () => fetchRun(runId),
    // A running run (a resume included) is followed until it pauses again or ends.
    refetchInterval: (q) => (q.state.data?.run.status === "running" ? 2_000 : false),
  });

  const status = data?.run.status;
  // A new pause is a new set of decisions: never carry one over.
  useEffect(() => {
    if (status !== "paused") {
      setDecisions({});
      setAnswers({});
      setOwnerAnswers({});
    }
    void queryClient.invalidateQueries({ queryKey: TASKS_QUERY_KEY });
  }, [status, queryClient]);

  const pending = useMemo(() => pendingOf(data), [data]);
  const callIds = pending.calls.map((c) => c.callId);
  const questionIds = pending.questions.map((q) => q.interruptId);
  const ownerIds = pending.ownerQuestions.map((q) => q.interruptId);
  const undecided = callIds.filter((id) => !decisions[id]).length;
  // A server's questions and Cameron's are answered together, in one resume.
  const unanswered =
    questionIds.filter((id) => !answers[id]).length +
    ownerIds.filter((id) => !ownerAnswers[id]).length;
  const asked = questionIds.length + ownerIds.length;
  const asksQuestions = asked > 0;
  const ready = asksQuestions ? unanswered === 0 : callIds.length > 0 && undecided === 0;

  if (isLoading) {
    return (
      <p className="text-muted-foreground flex items-center gap-2 px-7 py-6 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading the run…
      </p>
    );
  }
  if (error || !data) {
    return (
      <div className="px-4 py-6 md:px-7">
        <p className="text-foreground text-sm">
          {error ? "Couldn't load this run." : "There is no run with this id."}{" "}
          <Link href="/tasks" className="underline underline-offset-2">
            Back to tasks
          </Link>
        </p>
      </div>
    );
  }

  const { run, task, grantedTools, summary, lastError, messages, writes, threadDeletedAt } = data;
  const reload = () => queryClient.invalidateQueries({ queryKey: runQueryKey(runId) });
  const canDeleteThread = !!run.threadId && (run.status === "done" || run.status === "failed");

  async function deleteThread() {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(null);
    const result = await deleteRunThread(runId);
    if (!result.ok) setDeleteError(result.error);
    setConfirmDelete(false);
    await reload();
    setDeleting(false);
  }
  const { tone, label } = RUN_STATUS[run.status];

  const approvalCallbacks: ToolApprovalCallbacks = {
    decisions,
    undecided,
    batchSize: callIds.length,
    onApprove: (id) => record(id, "allow"),
    onApproveAlways: (id) => record(id, "allow", true),
    canAlwaysAllow: (name) => data.alwaysAllowable.includes(name),
    onDeny: (id, reason) => record(id, "deny", false, reason),
    onUndo: (id) =>
      setDecisions((d) => {
        const rest = { ...d };
        delete rest[id];
        return rest;
      }),
  };
  function record(id: string, decision: ApprovalDecision, always = false, reason?: string) {
    if (sending) return;
    const note = decision === "deny" ? reason?.trim() : undefined;
    setDecisions((d) => ({
      ...d,
      [id]: { decision, sent: false, ...(always && { always }), ...(note && { reason: note }) },
    }));
  }

  const elicitationCallbacks: ElicitationCallbacks = {
    onAnswer: (id, responses) => setAnswers((a) => ({ ...a, [id]: responses })),
    answered: Object.fromEntries(Object.keys(answers).map((id) => [id, { sent: false }])),
    unanswered,
    busy: sending,
  };

  const questionCallbacks: QuestionCallbacks = {
    onAnswer: (id, answer) => setOwnerAnswers((a) => ({ ...a, [id]: answer })),
    onChange: (id) =>
      setOwnerAnswers((a) => {
        const rest = { ...a };
        delete rest[id];
        return rest;
      }),
    answered: Object.fromEntries(
      Object.entries(ownerAnswers).map(([id, answer]) => [id, { answer, sent: false }]),
    ),
    unanswered,
    busy: sending,
  };

  // The tools of calls approved with "always allow", once each.
  const alwaysAllow = [
    ...new Set(pending.calls.filter((c) => decisions[c.callId]?.always).map((c) => c.name)),
  ];

  async function resume() {
    if (!ready || sending) return;
    setSending(true);
    setRefusal(null);
    const body = asksQuestions
      ? {
          ...(questionIds.length > 0 && {
            answers: Object.fromEntries(questionIds.map((id) => [id, answers[id]])),
          }),
          ...(ownerIds.length > 0 && {
            questions: Object.fromEntries(ownerIds.map((id) => [id, ownerAnswers[id]])),
          }),
        }
      : {
          decisions: Object.fromEntries(
            callIds.map((id) => [id, toWireDecision(decisions[id].decision, decisions[id].reason)]),
          ),
          ...(alwaysAllow.length > 0 && { alwaysAllow }),
        };
    const result = await resumeRun(runId, body);
    if (!result.ok) {
      // Refused: nothing resumed. Reload what the run is really waiting on, undecided again.
      setRefusal(result.error);
      setDecisions({});
      setAnswers({});
      setOwnerAnswers({});
    }
    await queryClient.invalidateQueries({ queryKey: runQueryKey(runId) });
    setSending(false);
  }

  const denies = Object.values(decisions).some((d) => d.decision === "deny");
  const unmatched = pending.questions.filter((q) => !q.toolCallId);
  const trigger = triggerLabel(run);
  const isChannelRun = run.source === "channel";

  return (
    <div className="h-full overflow-y-auto">
      <PageBar
        title={
          <span className="inline-flex items-center gap-2">
            <Link
              href={isChannelRun ? "/" : "/tasks"}
              aria-label={isChannelRun ? "Back to home" : "Back to tasks"}
              className="text-muted-foreground hover:text-foreground hover:bg-surface-warm -ml-1.5 inline-flex h-8 w-8 items-center justify-center rounded-md"
            >
              <ChevronLeft className="h-5 w-5" />
            </Link>
            <span className="min-w-0 break-all">{run.taskName}</span>
          </span>
        }
        meta={
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              {runKindLabel(run)} · {when(run.slot)}
            </span>
            <Status tone={tone}>{label}</Status>
          </span>
        }
      />

      <div className="px-4 pt-8 pb-10 md:px-8">
        <div className="mx-auto grid max-w-[1040px] gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_260px]">
          <div className="flex min-w-0 flex-col gap-10">
            {run.status === "failed" && (
              <section
                role="alert"
                className="border-destructive/50 bg-card rounded-lg border px-3.5 py-3"
              >
                <p className="text-destructive m-0 flex items-center gap-1.5 font-mono text-[11px] font-semibold tracking-[0.14em] uppercase">
                  <CircleAlert className="h-3.5 w-3.5" /> Run failed
                </p>
                <p className="text-foreground mt-1.5 mb-0 text-sm">
                  {lastError?.message ?? run.error ?? "The run stopped with an error."}
                </p>
                {lastError?.detail && lastError.detail !== lastError.message && (
                  <details className="mt-1.5">
                    <summary className="text-muted-foreground hover:text-foreground cursor-pointer font-mono text-[11px]">
                      details
                    </summary>
                    <pre className="bg-muted/50 text-muted-foreground mt-1.5 overflow-x-auto rounded-md px-3 py-2 font-mono text-xs whitespace-pre-wrap">
                      {lastError.detail}
                    </pre>
                  </details>
                )}
              </section>
            )}

            <Panel
              id="report"
              label="Cameron's report"
              aside={run.status === "running" ? "still running" : undefined}
            >
              <div className="px-3.5 py-3 text-sm">
                {summary ? (
                  <MessageMarkdown source={summary} math />
                ) : (
                  <p className="text-muted-foreground m-0">
                    {run.status === "running"
                      ? "Nothing yet: the run is working."
                      : threadDeletedAt
                        ? "The report was deleted with the transcript."
                        : "This run left no report."}
                  </p>
                )}
              </div>
            </Panel>

            {run.status === "paused" && (
              <section aria-labelledby="run-waiting-label" className="flex flex-col gap-3">
                <div className="flex flex-col gap-1">
                  <WaitingHeading
                    id="run-waiting-label"
                    label="Waiting for you"
                    count={callIds.length + asked}
                  />
                  <p className="text-muted-foreground m-0 text-[13px]">{pauseLine(run)}</p>
                </div>
                {pending.calls.length > 0 && (
                  <ToolActivityGroupCard
                    activities={pending.calls}
                    approvalCallbacks={approvalCallbacks}
                  />
                )}
                {pending.asking.length > 0 && (
                  <ToolActivityGroupCard
                    activities={pending.asking}
                    elicitationCallbacks={elicitationCallbacks}
                  />
                )}
                {pending.ownerQuestions.map((q) => (
                  <QuestionCard key={q.interruptId} pending={q} callbacks={questionCallbacks} />
                ))}
                {unmatched.map((q) => (
                  <ElicitationCard
                    key={q.interruptId}
                    elicitation={q}
                    callbacks={elicitationCallbacks}
                  />
                ))}
                {callIds.length + asked === 0 && (
                  <p className="text-muted-foreground m-0 text-sm">
                    Nothing here can be answered: reload, or check the transcript.
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-1">
                  <span className="text-muted-foreground text-xs">
                    {asksQuestions
                      ? `${asked - unanswered} of ${asked} answered`
                      : `${callIds.length - undecided} of ${callIds.length} decided`}
                    {!asksQuestions && callIds.length > 1 && " · a denial sends the step back"}
                  </span>
                  {asksQuestions &&
                    Object.keys(answers).length + Object.keys(ownerAnswers).length > 0 &&
                    !sending && (
                      <button
                        type="button"
                        onClick={() => {
                          setAnswers({});
                          setOwnerAnswers({});
                        }}
                        className="text-muted-foreground hover:text-foreground cursor-pointer text-xs underline underline-offset-2"
                      >
                        change answers
                      </button>
                    )}
                  <button
                    type="button"
                    disabled={!ready || sending}
                    onClick={resume}
                    className={`${decisionButton} ml-auto`}
                  >
                    {sending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Play className="h-3.5 w-3.5" aria-hidden />
                    )}
                    {denies ? "Send back to Cameron" : "Resume run"}
                  </button>
                  {refusal && (
                    <p role="alert" className="text-destructive m-0 w-full text-xs">
                      {refusal}
                    </p>
                  )}
                </div>
              </section>
            )}

            {run.status === "running" && (
              <p
                role="status"
                className="text-muted-foreground m-0 flex items-center gap-2 text-sm"
              >
                <Loader2 className="h-4 w-4 animate-spin" />
                Running on the server. You can close this page; it carries on.
              </p>
            )}

            <RunWrites runId={runId} writes={writes} onChanged={reload} />

            <section aria-labelledby="transcript-label" className="min-w-0">
              <button
                type="button"
                aria-expanded={transcriptOpen}
                onClick={() => setTranscriptOpen((o) => !o)}
                className="border-border hover:bg-surface-warm -mx-3.5 flex w-[calc(100%+1.75rem)] cursor-pointer items-center gap-2 rounded-md border-y px-3.5 py-3 text-left transition-colors"
              >
                {transcriptOpen ? (
                  <ChevronDown className="text-muted-foreground h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="text-muted-foreground h-3.5 w-3.5" />
                )}
                <h2 id="transcript-label" className={`text-muted-foreground m-0 ${monoLabel}`}>
                  Transcript
                </h2>
                <span className="text-muted-foreground ml-auto text-xs">
                  {threadDeletedAt
                    ? `deleted ${when(threadDeletedAt)}`
                    : `${messages.length} ${messages.length === 1 ? "message" : "messages"} · read-only`}
                </span>
              </button>
              {transcriptOpen && (
                <div className="py-4">
                  {messages.length > 0 ? (
                    <MessageList
                      messages={messages}
                      isSending={run.status === "running"}
                      autoScroll={false}
                    />
                  ) : (
                    <p className="text-muted-foreground m-0 text-sm">
                      {threadDeletedAt
                        ? "You deleted this run's transcript. The run and what it wrote are kept."
                        : "Nothing was written yet."}
                    </p>
                  )}
                </div>
              )}
            </section>
          </div>

          <aside aria-label="About this run" className="flex min-w-0 flex-col gap-4">
            <Panel id="run" label="Run">
              <Facts
                rows={[
                  [
                    isChannelRun ? "Channel" : "Task",
                    <span key="t" className="font-mono text-xs">
                      {run.taskName}
                    </span>,
                  ],
                  ["Trigger", trigger],
                  [slotLabel(run), when(run.slot)],
                  [run.status === "paused" ? "Last ran" : "Started", when(run.startedAt)],
                  ...(run.finishedAt
                    ? ([["Finished", when(run.finishedAt)]] as [string, string][])
                    : []),
                  ["Attempts", String(run.attempts)],
                  ...(data.models.length > 0
                    ? ([
                        [
                          data.models.length > 1 ? "Models" : "Model",
                          modelNames(data.models).join(", then "),
                        ],
                      ] as [string, string][])
                    : []),
                  ...(data.usage && !allUnreported(data.usage)
                    ? ([
                        [
                          "Tokens",
                          `${formatTokens(data.usage.input)} sent, ${formatTokens(data.usage.output)} received`,
                        ],
                      ] as [string, string][])
                    : []),
                  ...(data.usage && costLabel(data.usage)
                    ? ([["Cost", costLabel(data.usage)]] as [string, string][])
                    : []),
                ]}
              />
              {task && (
                <p className="text-muted-foreground border-border m-0 border-t px-3.5 py-2.5 text-xs">
                  {task.description}
                </p>
              )}
            </Panel>

            <Panel
              id="granted"
              label="Ran without asking"
              note={
                <Link
                  href={grantsHref(run)}
                  className="hover:text-foreground underline-offset-2 hover:underline"
                >
                  {isChannelRun ? "grants for email →" : "grants for this task →"}
                </Link>
              }
            >
              {grantedTools && grantedTools.length > 0 ? (
                <ul className="m-0 list-none p-0">
                  {grantedTools.map((tool) => (
                    <li
                      key={tool}
                      className={`${panelBlock} flex items-center gap-2 py-2 font-mono text-xs break-all`}
                    >
                      <span
                        aria-hidden
                        className="bg-term-green h-1.5 w-1.5 shrink-0 rounded-full"
                      />
                      {tool}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={`${panelBlock} text-muted-foreground m-0 text-[13px]`}>
                  {grantedTools
                    ? "Nothing granted: every write and server tool asks first."
                    : "Fixed when the run starts."}
                </p>
              )}
            </Panel>

            {run.threadId && (
              <p className="text-muted-foreground m-0 px-1 text-[11px]">
                A run is a record: it isn&apos;t a chat, and it can&apos;t be continued as one.
              </p>
            )}

            {canDeleteThread && (
              <div className="flex flex-col gap-2 px-1">
                {confirmDelete ? (
                  <div
                    role="alertdialog"
                    aria-label="Delete the transcript?"
                    className="border-destructive/50 bg-card flex flex-col gap-2 rounded-lg border px-3.5 py-3"
                  >
                    <p className="text-foreground m-0 text-[13px]">
                      Delete this run&apos;s transcript and Cameron&apos;s report? The run and what
                      it wrote stay. This can&apos;t be undone.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={deleteThread}
                        className="bg-destructive inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2.5 font-mono text-[11px] text-white disabled:opacity-50"
                      >
                        {deleting && <Loader2 className="h-3 w-3 animate-spin" />}
                        Delete transcript
                      </button>
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => setConfirmDelete(false)}
                        className="border-border hover:bg-accent inline-flex h-7 cursor-pointer items-center rounded-md border px-2.5 font-mono text-[11px]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="text-muted-foreground hover:text-destructive inline-flex w-fit cursor-pointer items-center gap-1.5 text-[11px] underline-offset-2 hover:underline"
                  >
                    <Trash2 className="h-3 w-3" /> Delete transcript
                  </button>
                )}
                {deleteError && (
                  <p role="alert" className="text-destructive m-0 text-xs">
                    {deleteError}
                  </p>
                )}
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
