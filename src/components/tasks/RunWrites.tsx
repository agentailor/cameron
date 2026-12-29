"use client";
import { useState } from "react";
import { Loader2, Undo2 } from "lucide-react";
import { undoRunWrite } from "@/lib/tasks/client";
import { connectedCalls } from "@/lib/tasks/writes";
import type { WriteRecordView } from "@/types/writeRecord";
import { ModelName } from "@/components/ui/ModelName";
import { Panel, StatusDot, panelRow, tagClass } from "@/components/ui/panel";

/** "Written by this run": every gated call the run made, with Undo where Cameron has one. */

const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

const ALLOWANCE_TEXT = {
  granted: "ran without asking",
  approved: "approved by you",
  ungated: "never asks",
} as const;

const secondaryButton =
  "border-border hover:bg-accent text-foreground inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 font-mono text-[11px] disabled:cursor-default disabled:opacity-50";

function countLine(writes: WriteRecordView[]): string {
  const ok = writes.filter((w) => w.ok).length;
  const connected = writes.filter((w) => w.ok && w.external).length;
  const undone = writes.filter((w) => w.undo === "undone").length;
  const failed = writes.length - ok;
  return [
    `${ok - connected} written`,
    ...(connected > 0 ? [connectedCalls(connected)] : []),
    ...(undone ? [`${undone} undone`] : []),
    ...(failed ? [`${failed} failed`] : []),
  ].join(" · ");
}

function WriteRow({
  runId,
  write,
  onChanged,
}: {
  runId: string;
  write: WriteRecordView;
  onChanged: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const undone = write.undo === "undone";

  async function undo() {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    const result = await undoRunWrite(runId, write.id);
    if (!result.ok) setRefusal(result.error);
    await onChanged();
    setBusy(false);
  }

  return (
    <li className={`${panelRow} flex flex-col gap-1.5`}>
      <div className="flex items-start gap-2.5">
        <span className="pt-1.5">
          <StatusDot tone={!write.ok ? "failed" : undone ? "idle" : "ok"} />
        </span>
        <div className="min-w-0 flex-1">
          <p
            className={`m-0 text-sm break-words ${undone ? "text-muted-foreground line-through" : "text-foreground"}`}
          >
            {write.summary}
          </p>
          <p className="text-muted-foreground m-0 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span className="font-mono break-all">{write.tool}</span>
            <span>{ALLOWANCE_TEXT[write.allowance]}</span>
            <span>{time(write.at)}</span>
            {write.model && <ModelName model={write.model} />}
          </p>
          {!write.ok && write.error && (
            <p className="text-destructive m-0 mt-1 text-xs break-words">Failed: {write.error}</p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {undone ? (
            <span className={tagClass()}>undone</span>
          ) : write.undo === "available" ? (
            <button
              type="button"
              disabled={busy}
              onClick={undo}
              className={secondaryButton}
              aria-label={`Undo: ${write.summary}`}
            >
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Undo2 className="h-3 w-3" />}
              Undo
            </button>
          ) : null}
        </div>
      </div>
      {write.ok && write.undo === "none" && (
        <p className="text-muted-foreground m-0 pl-4 text-xs">
          {write.external
            ? "No undo: this went to a connected server. Reverse it there if you need to."
            : write.tool === "remember"
              ? "No undo: it replaced a memory. Edit it under Memory if you need to."
              : "No undo for this tool yet: change it by hand if you need to."}
        </p>
      )}
      {refusal && (
        <p role="alert" className="text-destructive m-0 pl-4 text-xs">
          {refusal}
        </p>
      )}
      <details className="pl-4">
        <summary className="text-muted-foreground hover:text-foreground cursor-pointer font-mono text-[11px]">
          details
        </summary>
        <pre className="bg-muted/50 text-muted-foreground mt-1.5 max-h-64 overflow-auto rounded-md px-3 py-2 font-mono text-xs break-all whitespace-pre-wrap">
          {JSON.stringify({ arguments: write.args, result: write.result }, null, 2)}
        </pre>
      </details>
    </li>
  );
}

export function RunWrites({
  runId,
  writes,
  onChanged,
}: {
  runId: string;
  writes: WriteRecordView[];
  onChanged: () => Promise<unknown>;
}) {
  return (
    <Panel
      id="writes"
      label="Written by this run"
      aside={writes.length > 0 ? countLine(writes) : undefined}
      note="Undo removes what the run added, or puts back a memory it forgot, unless it changed since."
    >
      {writes.length > 0 ? (
        <ul className="m-0 list-none p-0">
          {writes.map((w) => (
            <WriteRow key={w.id} runId={runId} write={w} onChanged={onChanged} />
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground m-0 px-3.5 py-3 text-[13px]">
          Nothing yet. Writes and memory changes appear here as they run.
        </p>
      )}
    </Panel>
  );
}
