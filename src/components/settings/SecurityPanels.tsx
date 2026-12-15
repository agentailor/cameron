"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Panel, StatusDot, columnLabel, panelRow } from "@/components/ui/panel";
import { SECURITY_LOG_PAGE } from "@/lib/security/logPage";
import { groupRows, type LogRow } from "@/lib/security/eventWords";
import { activeAgo, formatWhen } from "@/lib/security/formatTime";
import { clearAllDrafts } from "@/lib/chat/drafts";

export interface SessionView {
  id: string;
  email: string;
  device: string;
  /** Stored only when Cameron trusts a proxy to say who connected. */
  ip: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

interface Cursor {
  occurredAt: string;
  id: string;
}

const quietButton =
  "text-muted-foreground hover:text-foreground cursor-pointer text-[13px] underline underline-offset-3 disabled:cursor-default disabled:no-underline disabled:opacity-60";

async function errorOf(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { message?: string } | null;
  return body?.message ?? "That didn't work. Try again.";
}

export const SecurityPanels = ({
  sessions,
  canManage,
  now,
  timezone,
  initialRows,
  initialCursor,
}: {
  sessions: SessionView[];
  /** False without sign-in: there are no sessions to list or end. */
  canManage: boolean;
  now: string;
  timezone: string;
  initialRows: LogRow[];
  initialCursor: Cursor | null;
}) => (
  <>
    {canManage && <SessionsPanel sessions={sessions} now={now} timezone={timezone} />}
    {/* Keyed by the newest row so a refresh after an action starts the log from the top again. */}
    <LogPanel
      key={initialRows[0]?.id ?? "empty"}
      timezone={timezone}
      initialRows={initialRows}
      initialCursor={initialCursor}
    />
    {canManage && <DangerZone />}
  </>
);

const SessionsPanel = ({
  sessions,
  now,
  timezone,
}: {
  sessions: SessionView[];
  now: string;
  timezone: string;
}) => {
  const router = useRouter();
  const severalAddresses = new Set(sessions.map((s) => s.email)).size > 1;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const signOutOther = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      const response = await fetch(`/api/auth/sessions/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!response.ok) setError(await errorOf(response));
      router.refresh();
    } catch {
      setError("Couldn't reach Cameron. Try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Panel
      id="sessions"
      label="SESSIONS"
      aside={
        <form method="post" action="/api/auth/sign-out" onSubmit={() => clearAllDrafts()}>
          <button type="submit" className={quietButton}>
            Sign out
          </button>
        </form>
      }
      note={error ? <span className="text-destructive">{error}</span> : undefined}
    >
      {sessions.map((s) => (
        <div key={s.id} className={`${panelRow} flex flex-wrap items-center gap-x-4 gap-y-2`}>
          <StatusDot tone="ok" />
          <div className="min-w-[240px] flex-1">
            <div className="text-sm font-medium">
              {s.device}
              {s.current && (
                <span className="text-muted-foreground ml-1.5 text-xs font-normal">
                  this session
                </span>
              )}
            </div>
            <div className="text-muted-foreground mt-0.5 text-xs">
              Signed in {formatWhen(s.createdAt, timezone)} · {activeAgo(s.lastSeenAt, now)}
              {severalAddresses ? ` · ${s.email}` : ""}
              {s.ip ? ` · ${s.ip}` : ""}
            </div>
          </div>
          <button
            type="button"
            disabled={s.current || busy !== null}
            onClick={() => signOutOther(s.id)}
            className={s.current ? "text-muted-foreground text-[13px]" : quietButton}
          >
            {s.current ? "Current" : busy === s.id ? "Signing out…" : "Sign out"}
          </button>
        </div>
      ))}
    </Panel>
  );
};

const LogPanel = ({
  timezone,
  initialRows,
  initialCursor,
}: {
  timezone: string;
  initialRows: LogRow[];
  initialCursor: Cursor | null;
}) => {
  const [rows, setRows] = useState(initialRows);
  const [cursor, setCursor] = useState(initialCursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const showOlder = async () => {
    if (!cursor) return;
    setLoading(true);
    setError(null);
    try {
      const query = new URLSearchParams({
        limit: String(SECURITY_LOG_PAGE),
        cursorOccurredAt: cursor.occurredAt,
        cursorId: cursor.id,
      });
      const response = await fetch(`/api/security/events?${query}`);
      if (!response.ok) throw new Error(await errorOf(response));
      const page = (await response.json()) as { rows: LogRow[]; nextCursor: Cursor | null };
      setRows((current) => [...current, ...page.rows]);
      setCursor(page.nextCursor);
    } catch {
      setError("Couldn't load older events. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const grouped = groupRows(rows);
  return (
    <Panel id="log" label="SECURITY LOG" aside="sign-ins and decisions, kept as written">
      {grouped.length === 0 ? (
        <p className={`${panelRow} text-muted-foreground text-sm`}>Nothing recorded yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[500px] border-collapse text-[13px]">
            <thead>
              <tr>
                <th className={`${columnLabel} w-[170px]`}>When</th>
                <th className={columnLabel}>What</th>
                <th className={columnLabel}>From</th>
              </tr>
            </thead>
            <tbody>
              {grouped.map((row) => (
                <tr key={row.id} className="border-border border-t">
                  <td className="text-muted-foreground px-3.5 py-2.5 text-xs whitespace-nowrap tabular-nums">
                    {formatWhen(row.occurredAt, timezone)}
                  </td>
                  <td className={`px-3.5 py-2.5 ${row.tone === "bad" ? "text-destructive" : ""}`}>
                    {row.text}
                    {row.count > 1 ? ` ×${row.count}` : ""}
                  </td>
                  <td className="text-muted-foreground px-3.5 py-2.5 text-xs">{row.from}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(cursor || error) && (
        <div className="flex items-center gap-3 px-3.5 pt-2">
          {cursor && (
            <button type="button" disabled={loading} onClick={showOlder} className={quietButton}>
              {loading ? "Loading…" : "Show older"}
            </button>
          )}
          {error && <span className="text-destructive text-xs">{error}</span>}
        </div>
      )}
    </Panel>
  );
};

const DangerZone = () => {
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signOutEverywhere = async () => {
    setWorking(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/sign-out-all", { method: "POST" });
      if (!response.ok) {
        setError(await errorOf(response));
        setWorking(false);
        return;
      }
      clearAllDrafts();
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load drops the signed-out page's data
      window.location.assign("/sign-in");
    } catch {
      setError("Couldn't reach Cameron. Try again.");
      setWorking(false);
    }
  };

  const danger =
    "border-destructive text-destructive hover:bg-destructive/10 inline-flex h-[34px] cursor-pointer items-center rounded-md border px-3.5 text-[13px] font-medium disabled:cursor-default disabled:opacity-60";
  return (
    <section
      aria-labelledby="danger-label"
      className="border-destructive/40 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[10px] border p-4"
    >
      <div className="min-w-[260px] flex-1">
        <h2 id="danger-label" className="m-0 text-sm font-semibold">
          Sign out everywhere
        </h2>
        <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
          Ends every session, this one included. Scheduled tasks and email keep running; anything
          waiting for you stays waiting.
        </p>
        {error && <p className="text-destructive mt-1 text-xs">{error}</p>}
      </div>
      {confirming ? (
        <div className="flex items-center gap-3">
          <span className="text-[13px]">Sign out of every session?</span>
          <button type="button" disabled={working} onClick={signOutEverywhere} className={danger}>
            {working ? "Signing out…" : "Yes, sign out everywhere"}
          </button>
          <button
            type="button"
            disabled={working}
            onClick={() => setConfirming(false)}
            className={quietButton}
          >
            Cancel
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className={danger}>
          Sign out everywhere
        </button>
      )}
    </section>
  );
};
