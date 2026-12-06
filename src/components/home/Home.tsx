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
import type { HomeAmount, HomeHeader, HomeRun, HomeTask } from "@/types/home";
import { fetchFirstRun } from "@/lib/firstRun/client";
import { ChatHero, ExamplePrompts } from "./ChatHero";
import { FIRST_RUN_QUERY_KEY, FirstRun, GetStarted } from "./FirstRun";
import { needsYouTag, pauseLine, plainSummary, showsTasks, writesLine } from "./homeView";

/**
 * Home at `/`: what needs the owner, recent runs, what's coming up, and the message box that
 * starts a chat. With nothing about tasks to show it is the chat hero. See docs/UI.md.
 */

// Every time on Home is shown in the owner's zone, not the browser's.
const when = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleString(undefined, {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const money = ({ value, currency }: HomeAmount) => {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
};

const rowLink = panelRow;

const KIND = { APPROVE: "approve", ANSWER: "answer", REVIEW: "review" } as const;

const NeedsYou = ({ runs, timeZone }: { runs: HomeRun[]; timeZone: string }) => {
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
          const verb = tag === "ANSWER" ? "Answer" : "Review";
          return (
            <DecisionTile
              key={run.id}
              kind={KIND[tag]}
              title={runTitle(run)}
              meta={
                <>
                  {pauseLine(run.pauseReason)} · started {when(run.startedAt, timeZone)}
                  {written + failed > 0 && ` · so far ${writesLine(run.writes)}`}
                </>
              }
              action={
                <span className="flex items-center gap-3.5">
                  {run.amount && (
                    <span className="text-foreground font-mono text-[15px] font-semibold tabular-nums">
                      {money(run.amount)}
                    </span>
                  )}
                  <Link
                    href={runHref(run.id)}
                    aria-label={`${verb}: ${runTitle(run)}`}
                    className={i === 0 ? decisionButton : quietDecisionButton}
                  >
                    {i === 0 ? "Review" : "Open"}
                  </Link>
                </span>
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

const RecentRun = ({ run, timeZone }: { run: HomeRun; timeZone: string }) => {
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
            {label} · {when(at, timeZone)}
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

const RecentRuns = ({ runs, timeZone }: { runs: HomeRun[]; timeZone: string }) => (
  <Panel
    id="recent-runs"
    label="Since you were away"
    aside={
      <Link href="/activity" className="hover:text-foreground">
        All activity →
      </Link>
    }
  >
    {runs.length > 0 ? (
      runs.map((run) => <RecentRun key={run.id} run={run} timeZone={timeZone} />)
    ) : (
      <p className="border-border text-muted-foreground m-0 border-t px-3.5 py-3 text-[13px]">
        No runs have finished yet.
      </p>
    )}
  </Panel>
);

const DateTile = ({ iso, first, timeZone }: { iso: string; first: boolean; timeZone: string }) => {
  const d = new Date(iso);
  const day = d.toLocaleString(undefined, { timeZone, day: "numeric" });
  return (
    <span
      aria-hidden
      className={`flex h-[38px] w-[38px] shrink-0 flex-col items-center justify-center rounded-lg leading-none ${
        first ? "bg-foreground text-background" : "bg-surface-warm"
      }`}
    >
      <span className="font-mono text-sm font-semibold">{day}</span>
      <span
        className={`mt-0.5 text-[8px] tracking-[0.12em] uppercase ${first ? "opacity-75" : "text-muted-foreground"}`}
      >
        {d.toLocaleString(undefined, { timeZone, month: "short" })}
      </span>
    </span>
  );
};

const ComingUp = ({
  tasks,
  off,
  timeZone,
}: {
  tasks: HomeTask[];
  off: number;
  timeZone: string;
}) => (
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
          <DateTile iso={task.nextRunAt} first={i === 0} timeZone={timeZone} />
          <span className="min-w-0">
            <span className="text-foreground block text-sm">{task.name}</span>
            <span className="text-muted-foreground mt-0.5 block text-xs">
              {when(task.nextRunAt, timeZone)}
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

const DateLine = ({ header }: { header: HomeHeader }) => (
  <header>
    <h1 className="text-foreground m-0 text-[22px] leading-tight font-semibold tracking-[-0.01em]">
      {header.greeting}
    </h1>
    <p className="text-muted-foreground m-0 mt-1.5 text-[13px]">
      {[header.date, ...(header.nextRun ? [`next run ${header.nextRun}`] : [])].join(" · ")}
    </p>
  </header>
);

export const Home = ({ onSend, isSending, isConfigured, starter }: EmptyThreadProps) => {
  // Same query as the header's count, so the two never disagree.
  const { data, isPending } = useQuery({
    queryKey: HOME_QUERY_KEY,
    queryFn: fetchHome,
    refetchInterval: 30_000,
  });

  // Nothing cached (`gcTime: 0`), so a return to `/` never shows a stale step for a moment.
  const firstRun = useQuery({
    queryKey: FIRST_RUN_QUERY_KEY,
    queryFn: fetchFirstRun,
    gcTime: 0,
    retry: false,
  });

  // Blank while loading rather than flashing the hero; on an error, the hero.
  if (isPending || firstRun.isPending) return <div className="flex-1" />;
  if (!showsTasks(data)) {
    const state = firstRun.data;
    if (state && state.step !== "done")
      return (
        <FirstRun
          step={state.step}
          hasData={state.hasData}
          timezoneSet={state.timezoneSet}
          currency={state.currency}
        />
      );
    if (state && !state.hasData) {
      return (
        <GetStarted
          greeting={data?.header.greeting ?? "Welcome"}
          onSend={onSend}
          isSending={isSending}
          starter={starter}
        />
      );
    }
    return (
      <ChatHero
        onSend={onSend}
        isSending={isSending}
        isConfigured={isConfigured}
        starter={starter}
      />
    );
  }
  const home = data!;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-4 pt-7 pb-4 md:px-8">
          <div className="mx-auto flex max-w-[1040px] flex-col gap-9">
            <DateLine header={home.header} />
            <NeedsYou runs={home.needsYou} timeZone={home.timezone} />
            <div className="flex flex-wrap items-start gap-x-12 gap-y-8">
              <div className="min-w-0 flex-[2_1_440px]">
                <RecentRuns runs={home.recent} timeZone={home.timezone} />
              </div>
              <div className="min-w-0 flex-[1_1_260px]">
                <ComingUp tasks={home.comingUp} off={home.tasksOff} timeZone={home.timezone} />
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="shrink-0 px-4 pt-3 pb-6 md:px-8">
        <div className="mx-auto max-w-[1040px]">
          {isConfigured ? (
            <>
              <MessageInput onSendMessage={onSend} isLoading={isSending} initialText={starter} />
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
