"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { HOME_QUERY_KEY, fetchHome } from "@/lib/tasks/client";
import { runHref } from "@/components/tasks/runNotice";
import { pauseLine, writesLine } from "@/components/home/homeView";
import { runTitle } from "@/lib/tasks/runSource";
import type { HomeRun } from "@/types/home";

/** How many finished runs the list adds under what needs the owner. */
const RECENT_SHOWN = 3;

const when = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleString(undefined, {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const Entry = ({
  run,
  waiting,
  timeZone,
  onNavigate,
}: {
  run: HomeRun;
  waiting: boolean;
  timeZone: string;
  onNavigate: () => void;
}) => (
  <li>
    <Link
      href={runHref(run.id)}
      onClick={onNavigate}
      className="hover:bg-surface-warm border-border flex gap-2.5 border-t px-3.5 py-2.5 text-[13px]"
    >
      <span
        aria-hidden
        className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${waiting ? "bg-brand" : "border-border border"}`}
      />
      <span className="min-w-0">
        <span className="text-foreground block truncate font-medium">
          {runTitle(run)} {waiting ? "needs you" : "finished"}
        </span>
        <span className="text-muted-foreground mt-0.5 block text-xs">
          {waiting
            ? `${pauseLine(run.pauseReason)} · ${when(run.startedAt, timeZone)}`
            : `${writesLine(run.writes)} · ${when(run.finishedAt ?? run.startedAt, timeZone)}`}
        </span>
      </span>
    </Link>
  </li>
);

/**
 * The notification bell: a count of runs that need the owner and a list of them, then the latest
 * finished runs. Reads Home's own query, so the count and Home's Needs you never disagree.
 */
export const NotificationsBell = () => {
  const { data } = useQuery({
    queryKey: HOME_QUERY_KEY,
    queryFn: fetchHome,
    refetchInterval: 30_000,
  });
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const count = data?.needsYou.length ?? 0;
  const timeZone = data?.timezone ?? "UTC";
  const recent = (data?.recent ?? []).slice(0, RECENT_SHOWN);

  return (
    <div ref={wrap} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={count > 0 ? `Notifications, ${count} need you` : "Notifications"}
        aria-expanded={open}
        aria-haspopup="true"
        className={`text-muted-foreground hover:bg-accent hover:text-foreground relative inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition-colors ${open ? "bg-accent text-foreground" : ""}`}
      >
        <Bell className="h-[18px] w-[18px]" aria-hidden />
        {count > 0 && (
          <span className="bg-brand text-brand-foreground ring-background absolute -top-0.5 -right-1 flex h-[15px] min-w-[15px] items-center justify-center rounded-full px-1 text-[10px] leading-none font-bold ring-2">
            {count}
          </span>
        )}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="border-border bg-card absolute top-11 right-0 z-40 w-[340px] max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border shadow-lg"
        >
          <h2 className="m-0 px-3.5 pt-3 pb-2 text-[13px] font-semibold">Notifications</h2>
          {count === 0 && recent.length === 0 && (
            <p className="text-muted-foreground border-border m-0 border-t px-3.5 py-3 text-[13px]">
              Nothing needs you.
            </p>
          )}
          <ul className="m-0 list-none p-0">
            {(data?.needsYou ?? []).map((run) => (
              <Entry
                key={run.id}
                run={run}
                waiting
                timeZone={timeZone}
                onNavigate={() => setOpen(false)}
              />
            ))}
            {recent.map((run) => (
              <Entry
                key={run.id}
                run={run}
                waiting={false}
                timeZone={timeZone}
                onNavigate={() => setOpen(false)}
              />
            ))}
          </ul>
          <Link
            href="/activity"
            onClick={() => setOpen(false)}
            className="text-muted-foreground hover:text-foreground border-border block border-t px-3.5 py-2.5 text-center text-xs"
          >
            View all activity →
          </Link>
        </div>
      )}
    </div>
  );
};
