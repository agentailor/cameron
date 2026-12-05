"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { HOME_QUERY_KEY, fetchHome } from "@/lib/tasks/client";
import { MessageInput } from "@/components/MessageInput";
import { NotConfiguredNotice } from "@/components/NotConfiguredNotice";
import type { EmptyThreadProps } from "@/components/Thread";
import {
  DecisionTile,
  WaitingHeading,
  decisionButton,
  quietDecisionButton,
} from "@/components/ui/approvalCard";
import { Panel, RUN_STATUS, StatusDot, panelRow } from "@/components/ui/panel";
import { runHref } from "@/components/tasks/runNotice";
import { runTitle } from "@/lib/tasks/runSource";
import type { HomeResponse, HomeRun, HomeTask } from "@/types/home";
import { ChatHero, ExamplePrompts } from "./ChatHero";
import { needsYouTag, pauseLine, plainSummary, showsTasks, writesLine } from "./homeView";

/**
 * Home at `/`: what needs the owner, recent runs, what's coming up, and the message box that
 * starts a chat. With nothing about tasks to show it is the chat hero. See docs/UI.md.
 */

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const rowLink = panelRow;

const KIND = { APPROVE: "approve", ANSWER: "answer", REVIEW: "review" } as const;

const NeedsYou = ({ runs }: { runs: HomeRun[] }) => {
  if (runs.length === 0) {
    return (
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <StatusDot tone="ok" />
        <span className="text-foreground text-sm font-semibold">Nothing needs you.</span>
        <span className="text-muted-foreground text-[13px]">
          Approvals and questions from task runs and email land here.
        </span>
      </div>
    );
  }
  return (
    <section aria-labelledby="needs-you-label" className="flex flex-col gap-2">
      <WaitingHeading id="needs-you-label" label="Needs you" count={runs.length} />
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {runs.map((run, i) => {
          const tag = needsYouTag(run.pauseReason);
          const { written, failed } = run.writes;
          const action = tag === "ANSWER" ? "Answer" : "Review";
          return (
            <DecisionTile
              key={run.id}
              kind={KIND[tag]}
              title={runTitle(run)}
              meta={
                <>
                  {pauseLine(run.pauseReason)} · started {when(run.startedAt)}
                  {written + failed > 0 && ` · so far ${writesLine(run.writes)}`}
                </>
              }
              action={
                <Link
                  href={runHref(run.id)}
                  aria-label={`${action}: ${runTitle(run)}`}
                  className={i === 0 ? decisionButton : quietDecisionButton}
                >
                  {action}
                </Link>
              }
            >
              {run.summary && (
                <p className="text-foreground/80 m-0 mt-1 line-clamp-2 text-[13px] leading-relaxed">
                  {plainSummary(run.summary)}
                </p>
              )}
            </DecisionTile>
          );
        })}
      </ul>
    </section>
  );
};

const RecentRun = ({ run }: { run: HomeRun }) => {
  const { tone, label } = RUN_STATUS[run.status];
  const at = run.finishedAt ?? run.startedAt;
  return (
    <Link href={runHref(run.id)} className={`${rowLink} flex gap-3`}>
      <span className="mt-[7px]">
        <StatusDot tone={tone} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <span className="text-foreground text-sm font-medium">{runTitle(run)}</span>
          <span
            className={`text-xs ${run.status === "failed" ? "text-destructive" : "text-muted-foreground"}`}
          >
            {label} · {when(at)}
            {run.status !== "running" && ` · ${writesLine(run.writes)}`}
          </span>
        </span>
        {run.status === "failed" && run.error ? (
          <span className="text-foreground/80 mt-1 line-clamp-2 block text-[13px] leading-relaxed break-words">
            {run.error}
          </span>
        ) : (
          run.summary && (
            <span className="text-foreground/80 mt-1 line-clamp-2 block text-[13px] leading-relaxed">
              {plainSummary(run.summary)}
            </span>
          )
        )}
      </span>
    </Link>
  );
};

const RecentRuns = ({ runs }: { runs: HomeRun[] }) => (
  <Panel
    id="recent-runs"
    label="Recent runs"
    aside={
      <Link href="/tasks#runs" className="hover:text-foreground">
        All runs →
      </Link>
    }
  >
    {runs.length > 0 ? (
      runs.map((run) => <RecentRun key={run.id} run={run} />)
    ) : (
      <p className="border-border text-muted-foreground m-0 border-t px-3.5 py-3 text-[13px]">
        No runs have finished yet.
      </p>
    )}
  </Panel>
);

const DateTile = ({ iso, first }: { iso: string; first: boolean }) => {
  const d = new Date(iso);
  return (
    <span
      aria-hidden
      className={`flex h-[38px] w-[38px] shrink-0 flex-col items-center justify-center rounded-lg leading-none ${
        first ? "bg-foreground text-background" : "bg-surface-warm"
      }`}
    >
      <span className="font-mono text-sm font-semibold">{d.getDate()}</span>
      <span
        className={`mt-0.5 text-[8px] tracking-[0.12em] uppercase ${first ? "opacity-75" : "text-muted-foreground"}`}
      >
        {d.toLocaleString(undefined, { month: "short" })}
      </span>
    </span>
  );
};

const ComingUp = ({ tasks, off }: { tasks: HomeTask[]; off: number }) => (
  <Panel
    id="coming-up"
    label="Coming up"
    aside={
      <Link href="/tasks" className="hover:text-foreground">
        Tasks →
      </Link>
    }
    note={off > 0 ? `${off} ${off === 1 ? "task is" : "tasks are"} off.` : undefined}
  >
    {tasks.length > 0 ? (
      tasks.map((task, i) => (
        <Link key={task.name} href="/tasks" className={`${rowLink} flex items-center gap-3`}>
          <DateTile iso={task.nextRunAt} first={i === 0} />
          <span className="min-w-0">
            <span className="text-foreground block text-sm">{task.name}</span>
            <span className="text-muted-foreground mt-0.5 block text-xs">
              {when(task.nextRunAt)}
            </span>
          </span>
        </Link>
      ))
    ) : (
      <p className="border-border text-muted-foreground m-0 border-t px-3.5 py-3 text-[13px]">
        No task is turned on.
      </p>
    )}
  </Panel>
);

const greeting = (hour: number) =>
  hour < 5
    ? "Good evening"
    : hour < 12
      ? "Good morning"
      : hour < 18
        ? "Good afternoon"
        : "Good evening";

const DateLine = ({ home }: { home: HomeResponse }) => {
  const next = home.comingUp[0];
  const waiting = home.needsYou.length;
  const now = new Date();
  const parts = [
    now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }),
    ...(waiting > 0 ? [`${waiting} ${waiting === 1 ? "run waits" : "runs wait"} for you`] : []),
    ...(next ? [`next run ${when(next.nextRunAt)}`] : []),
  ];
  return (
    <header>
      <h1 className="text-foreground m-0 text-[22px] leading-tight font-semibold tracking-[-0.01em]">
        {greeting(now.getHours())}
      </h1>
      <p className="text-muted-foreground m-0 mt-1.5 text-[13px]">{parts.join(" · ")}</p>
    </header>
  );
};

export const Home = ({ onSend, isSending, isConfigured }: EmptyThreadProps) => {
  // Same query as the header's count, so the two never disagree.
  const { data, isPending } = useQuery({
    queryKey: HOME_QUERY_KEY,
    queryFn: fetchHome,
    refetchInterval: 30_000,
  });

  // Blank while loading rather than flashing the hero; on an error, the hero.
  if (isPending) return <div className="flex-1" />;
  if (!showsTasks(data)) {
    return <ChatHero onSend={onSend} isSending={isSending} isConfigured={isConfigured} />;
  }
  const home = data!;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-4 pt-7 pb-4 md:px-8">
          <div className="mx-auto flex max-w-[1040px] flex-col gap-9">
            <DateLine home={home} />
            <NeedsYou runs={home.needsYou} />
            <div className="flex flex-wrap items-start gap-x-12 gap-y-8">
              <div className="min-w-0 flex-[2_1_440px]">
                <RecentRuns runs={home.recent} />
              </div>
              <div className="min-w-0 flex-[1_1_260px]">
                <ComingUp tasks={home.comingUp} off={home.tasksOff} />
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="shrink-0 px-4 pt-3 pb-6 md:px-8">
        <div className="mx-auto max-w-[1040px]">
          {isConfigured ? (
            <>
              <MessageInput onSendMessage={onSend} isLoading={isSending} />
              {/* Off on phones: the panels need the height. */}
              <div className="mt-3 hidden sm:block">
                <ExamplePrompts onSend={onSend} />
              </div>
            </>
          ) : (
            <NotConfiguredNotice />
          )}
        </div>
      </div>
    </div>
  );
};
