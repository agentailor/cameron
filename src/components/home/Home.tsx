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
import { ChatHero } from "./ChatHero";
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
          const { written, connected, failed } = run.writes;
          const verb = tag === "ANSWER" ? "Answer" : "Review";
          return (
            <DecisionTile
              key={run.id}
              kind={KIND[tag]}
              title={runTitle(run)}
              meta={
                <>
                  {pauseLine(run.pauseReason)} · started {when(run.startedAt, timeZone)}
                  {written + connected + failed > 0 && ` · so far ${writesLine(run.writes)}`}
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

/** A row's description is one line of at most this many characters; the full text is on hover. */
export const ROW_DESCRIPTION_MAX = 60;

/** Rows each of Since you were away and Coming up show. */
export const GROUP_MAX = 5;

const RecentRun = ({ run, timeZone }: { run: HomeRun; timeZone: string }) => {
  const { tone, label } = RUN_STATUS[run.status];
  const at = run.finishedAt ?? run.startedAt;
  const source = run.status === "failed" ? run.error : run.summary;
  const full = source ? plainSummary(source, 600) : "";
  const description = source ? plainSummary(source, ROW_DESCRIPTION_MAX) : "";
  return (
    <Link
      href={runHref(run.id)}
      className={`${rowLink} flex flex-wrap items-baseline gap-x-3 gap-y-0.5 @xl:flex-nowrap`}
    >
      <span className="self-center">
        <StatusDot tone={tone} />
      </span>
      <span className="text-foreground min-w-0 flex-1 truncate text-sm font-medium @xl:flex-none">
        {runTitle(run)}
      </span>
      {/* Narrow: under the title and the date, lined up with the title. Wide: between them. */}
      <span className="order-last flex min-w-0 basis-full flex-col gap-0.5 pl-[18px] @xl:order-none @xl:flex-1 @xl:basis-0 @xl:flex-row @xl:items-baseline @xl:gap-3 @xl:pl-0">
        <span
          className={`shrink-0 text-xs ${run.status === "failed" ? "text-destructive" : "text-muted-foreground"}`}
        >
          {[run.status !== "done" && label, run.status !== "running" && writesLine(run.writes)]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {description && (
          <span
            title={full}
            className={`min-w-0 truncate text-[13px] @xl:flex-1 ${run.status === "failed" ? "text-destructive/80" : "text-muted-foreground"}`}
          >
            {description}
          </span>
        )}
      </span>
      <span className="text-muted-foreground shrink-0 text-xs">{when(at, timeZone)}</span>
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
      <div className="@container">
        {runs.slice(0, GROUP_MAX).map((run) => (
          <RecentRun key={run.id} run={run} timeZone={timeZone} />
        ))}
      </div>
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
        Automated tasks →
      </Link>
    }
    note={
      off > 0 || tasks.length > GROUP_MAX
        ? [
            tasks.length > GROUP_MAX ? `${tasks.length - GROUP_MAX} more scheduled.` : null,
            off > 0 ? `${off} ${off === 1 ? "task is" : "tasks are"} off.` : null,
          ]
            .filter(Boolean)
            .join(" ")
        : undefined
    }
  >
    {tasks.length > 0 ? (
      tasks.slice(0, GROUP_MAX).map((task, i) => (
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

export const Home = ({ onSend, isSending, isConfigured, starter, draftKey }: EmptyThreadProps) => {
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
          draftKey={draftKey}
        />
      );
    }
    return (
      <ChatHero
        onSend={onSend}
        isSending={isSending}
        isConfigured={isConfigured}
        starter={starter}
        draftKey={draftKey}
      />
    );
  }
  const home = data!;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-6 pt-4 pb-4 md:px-12">
          <div className="mx-auto flex max-w-[720px] flex-col gap-9">
            <DateLine header={home.header} />
            <NeedsYou runs={home.needsYou} timeZone={home.timezone} />
            <RecentRuns runs={home.recent} timeZone={home.timezone} />
            <ComingUp tasks={home.comingUp} off={home.tasksOff} timeZone={home.timezone} />
          </div>
        </div>
      </div>
      {/* Clear space between the last row and the message box. */}
      <div
        aria-hidden
        className="from-background pointer-events-none -mt-8 h-8 shrink-0 bg-gradient-to-t to-transparent"
      />
      <div className="shrink-0 px-6 pt-8 pb-6 md:px-12">
        <div className="mx-auto max-w-[720px]">
          {isConfigured ? (
            <MessageInput
              onSendMessage={onSend}
              isLoading={isSending}
              initialText={starter}
              draftKey={draftKey}
            />
          ) : (
            <NotConfiguredNotice />
          )}
        </div>
      </div>
    </div>
  );
};
