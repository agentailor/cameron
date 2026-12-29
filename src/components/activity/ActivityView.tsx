"use client";
import { useState } from "react";
import Link from "next/link";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, Loader2, Mail, MessageCircle, Undo2 } from "lucide-react";
import { ACTIVITY_QUERY_KEY, fetchActivity } from "@/lib/activity/client";
import { groupByDay, timeLabel } from "@/lib/activity/days";
import { ALLOWANCE_WORDS, type ActivityFilter } from "@/lib/activity/view";
import { TASKS_QUERY_KEY, removeWriteRecord, undoWriteById } from "@/lib/tasks/client";
import { plainSummary } from "@/components/home/homeView";
import { ModelName } from "@/components/ui/ModelName";
import { RUN_STATUS, Status, monoLabel, panelRow } from "@/components/ui/panel";
import type {
  ActivityAmount,
  ActivityItem,
  ActivityRun,
  ActivitySource,
  ActivityWrite,
} from "@/types/activity";

/** Everything Cameron did, newest first, by day. See docs/UI.md (Activity). */

const SOURCES: { id: ActivitySource; label: string }[] = [
  { id: "all", label: "All" },
  { id: "chat", label: "Chats" },
  { id: "task", label: "Automated tasks" },
  { id: "email", label: "Email" },
];

const ghostButton =
  "text-muted-foreground hover:text-foreground hover:bg-accent inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs disabled:cursor-default disabled:opacity-50";
const outlineButton =
  "border-border hover:bg-accent text-foreground inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs disabled:cursor-default disabled:opacity-50";

function SourceIcon({ source }: { source: "chat" | "task" | "email" }) {
  const Icon = source === "chat" ? MessageCircle : source === "email" ? Mail : Clock;
  return (
    <span
      aria-hidden
      className="bg-surface-warm text-foreground/80 flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[7px]"
    >
      <Icon className="h-[13px] w-[13px]" />
    </span>
  );
}

function money({ value, currency, direction }: ActivityAmount): string {
  let text: string;
  try {
    text = new Intl.NumberFormat(undefined, { style: "currency", currency }).format(value);
  } catch {
    text = `${value.toFixed(2)} ${currency}`;
  }
  return direction === "income" ? `+${text}` : text;
}

function WriteRow({ write, timeZone }: { write: ActivityWrite; timeZone: string }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<"undo" | "remove" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const undone = write.undo === "undone";
  const struck = undone ? "text-muted-foreground line-through" : "text-foreground";

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ACTIVITY_QUERY_KEY }),
      queryClient.invalidateQueries({ queryKey: TASKS_QUERY_KEY }),
    ]);

  async function undo() {
    if (busy) return;
    setBusy("undo");
    setProblem(null);
    const result = await undoWriteById(write.id);
    if (!result.ok) setProblem(result.error);
    await refresh();
    setBusy(null);
  }

  async function remove() {
    if (busy) return;
    setBusy("remove");
    setProblem(null);
    const result = await removeWriteRecord(write.id);
    if (!result.ok) {
      setProblem(result.error);
      setBusy(null);
      return;
    }
    await refresh();
  }

  return (
    <li className={`${panelRow} flex flex-col gap-2`}>
      <div className="flex items-start gap-3.5">
        <span className="text-muted-foreground w-11 shrink-0 pt-0.5 text-xs tabular-nums">
          {timeLabel(new Date(write.at), timeZone)}
        </span>
        <SourceIcon source={write.origin} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <span className={`text-sm font-medium break-words ${struck}`}>{write.summary}</span>
            {write.amount && (
              <span className={`text-sm font-semibold tabular-nums ${struck}`}>
                {money(write.amount)}
              </span>
            )}
            {undone && <span className="text-muted-foreground text-xs">undone by you</span>}
          </div>
          <p className="text-muted-foreground m-0 mt-0.5 text-xs">
            from{" "}
            {write.from.href ? (
              <Link
                href={write.from.href}
                className="hover:text-foreground underline underline-offset-2"
              >
                {write.from.label}
              </Link>
            ) : (
              write.from.label
            )}{" "}
            · {ALLOWANCE_WORDS[write.allowance]}
            {write.model && (
              <>
                {" "}
                · <ModelName model={write.model} />
              </>
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {write.undo === "available" && (
            <button
              type="button"
              className={ghostButton}
              disabled={busy !== null}
              onClick={undo}
              aria-label={`Undo: ${write.summary}`}
            >
              {busy === "undo" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Undo2 className="h-3 w-3" />
              )}
              Undo
            </button>
          )}
          {!confirming && (
            <button
              type="button"
              className={ghostButton}
              onClick={() => setConfirming(true)}
              aria-label={`Remove from Activity: ${write.summary}`}
            >
              Remove
            </button>
          )}
        </div>
      </div>
      {confirming && (
        <div className="text-foreground/80 ml-[84px] flex flex-wrap items-center gap-x-3 gap-y-2 text-xs leading-relaxed">
          <span className="max-w-[56ch]">
            Remove from Activity? This only removes the record, not what Cameron wrote
            {write.undo === "available" ? ", and you won't be able to undo it from here" : ""}.
          </span>
          <button type="button" className={outlineButton} disabled={busy !== null} onClick={remove}>
            {busy === "remove" && <Loader2 className="h-3 w-3 animate-spin" />}
            Remove record
          </button>
          <button
            type="button"
            className={ghostButton}
            disabled={busy !== null}
            onClick={() => setConfirming(false)}
          >
            Keep it
          </button>
        </div>
      )}
      {problem && (
        <p role="alert" className="text-destructive m-0 ml-[84px] text-xs">
          {problem}
        </p>
      )}
    </li>
  );
}

function RunRow({ run, timeZone }: { run: ActivityRun; timeZone: string }) {
  const { tone, label } = RUN_STATUS[run.status];
  const text = run.status === "failed" && run.error ? run.error : run.summary;
  return (
    <li className={`${panelRow} flex items-start gap-3.5`}>
      <span className="text-muted-foreground w-11 shrink-0 pt-0.5 text-xs tabular-nums">
        {timeLabel(new Date(run.at), timeZone)}
      </span>
      <SourceIcon source={run.source === "channel" ? "email" : "task"} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <span className="text-foreground text-sm font-medium break-words">{run.title} ran</span>
          {run.status === "paused" ? (
            <Link href={run.href} aria-label={`${run.title}: waiting for you`}>
              <Status tone={tone}>{label}</Status>
            </Link>
          ) : (
            <Status tone={tone}>{label}</Status>
          )}
        </div>
        <p className="text-muted-foreground m-0 mt-0.5 text-xs">
          {run.source === "channel" ? "email message" : "task"}
        </p>
        {text && (
          <p
            className={`m-0 mt-1.5 line-clamp-2 text-[13px] leading-relaxed break-words ${run.status === "failed" ? "text-destructive" : "text-foreground/80"}`}
          >
            {plainSummary(text)}
          </p>
        )}
      </div>
      <Link href={run.href} className={`${ghostButton} shrink-0`}>
        Open run →
      </Link>
    </li>
  );
}

/** Keeps the address in step with the filter, so a link or a reload opens the same view. */
function showFilter(source: ActivitySource, changesOnly: boolean) {
  const params = new URLSearchParams();
  if (source !== "all") params.set("source", source);
  if (changesOnly) params.set("changes", "true");
  const query = params.toString();
  window.history.replaceState(null, "", query ? `/activity?${query}` : "/activity");
}

export function ActivityView({ initial }: { initial: ActivityFilter }) {
  const [source, setSourceState] = useState<ActivitySource>(initial.source);
  const [changesOnly, setChangesOnlyState] = useState(initial.changesOnly);
  const setSource = (next: ActivitySource) => {
    setSourceState(next);
    showFilter(next, changesOnly);
  };
  const setChangesOnly = (next: boolean) => {
    setChangesOnlyState(next);
    showFilter(source, next);
  };
  const { data, isLoading, isError, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useInfiniteQuery({
      queryKey: [...ACTIVITY_QUERY_KEY, source, changesOnly],
      queryFn: ({ pageParam }) => fetchActivity({ source, changesOnly }, pageParam),
      initialPageParam: null as string | null,
      getNextPageParam: (last) => last.nextCursor,
    });
  const timeZone = data?.pages[0]?.timezone ?? "UTC";
  const items: ActivityItem[] = data?.pages.flatMap((p) => p.items) ?? [];
  const days = groupByDay(items, new Date(), timeZone);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div role="group" aria-label="Where it started" className="flex flex-wrap gap-0.5">
          {SOURCES.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={source === s.id}
              onClick={() => setSource(s.id)}
              className={`h-[30px] cursor-pointer rounded-full px-3 text-[13px] ${
                source === s.id
                  ? "bg-accent text-foreground font-medium"
                  : "text-foreground/80 hover:text-foreground"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
        <label className="text-foreground/80 ml-auto inline-flex cursor-pointer items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={changesOnly}
            onChange={(e) => setChangesOnly(e.target.checked)}
            className="accent-foreground h-4 w-4"
          />
          Only changes to my data
        </label>
      </div>

      {isError ? (
        <p role="alert" className="text-destructive m-0 text-sm">
          Couldn&apos;t load activity.
        </p>
      ) : isLoading ? (
        <p className="text-muted-foreground m-0 text-[13px]">Loading…</p>
      ) : days.length === 0 ? (
        <p className="border-border text-muted-foreground m-0 border-t py-4 text-[13px]">
          Nothing here for this filter.
        </p>
      ) : (
        days.map((day) => (
          <section key={day.key} aria-label={day.label}>
            <h2 className={`text-muted-foreground m-0 mb-1.5 ${monoLabel}`}>{day.label}</h2>
            <ul className="m-0 -mx-3.5 list-none p-0">
              {day.items.map((item) =>
                item.kind === "write" ? (
                  <WriteRow key={`write:${item.id}`} write={item} timeZone={timeZone} />
                ) : (
                  <RunRow key={`run:${item.id}`} run={item} timeZone={timeZone} />
                ),
              )}
            </ul>
          </section>
        ))
      )}

      {hasNextPage && (
        <div>
          <button
            type="button"
            className={outlineButton}
            disabled={isFetchingNextPage}
            onClick={() => fetchNextPage()}
          >
            {isFetchingNextPage && <Loader2 className="h-3 w-3 animate-spin" />}
            Show older
          </button>
        </div>
      )}

      <p className={`text-muted-foreground m-0 text-xs leading-relaxed`}>
        Undo is offered for what Cameron logged and for memories it saved or forgot. Cameron
        can&apos;t tell whether a connected tool changed something or only read it, so those calls
        aren&apos;t under &ldquo;Only changes to my data&rdquo; and can&apos;t be undone from here.
        Removing an entry only removes the record, not what it wrote.
      </p>
    </div>
  );
}
