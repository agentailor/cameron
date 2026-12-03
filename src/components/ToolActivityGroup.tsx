"use client";

import React, { useState } from "react";
import { ChevronDown, ChevronRight, Check, CheckCheck, X, Lock } from "lucide-react";
import type {
  ElicitationCallbacks,
  RecordedDecision,
  ToolApprovalCallbacks,
} from "@/types/message";
import { ElicitationCard } from "./ElicitationCard";
import type { ToolActivity } from "@/services/toolActivity";
import { summarizeActivities, summarizeResult } from "@/services/toolSummary";
import { ToolArgs, ToolResult, renderersFor } from "./toolRenderers";
import { Chart } from "./charts/Chart";
import { isGatedTool } from "@/lib/agent/gatedTools";
import { ApprovalCard } from "./ui/approvalCard";
import type { ChartPayload } from "./charts/types";

/**
 * One card for a run of tool calls. A call and its result are ONE operation, so they render
 * together — the split across two components was inherited from the template and cost two
 * full-width cards per call.
 *
 * Collapsed by default: for most tools the arguments and the payload are machinery, not answers.
 * Three things are never hidden, because hiding them would hide the product:
 *   - a GATED call's arguments (a built-in write or any MCP tool) — you cannot approve what
 *     you cannot read;
 *   - a CHART — it is the answer itself, not a detail of one;
 *   - a result the user is asked to review (`open` in the renderer config) — a delete preview.
 */

const isChartPayload = (v: unknown): v is ChartPayload => {
  const p = v as ChartPayload | undefined;
  return !!p && typeof p === "object" && !!p.spec && Array.isArray(p.rows);
};

const contentOf = (activity: ToolActivity): string => {
  const content = activity.result?.data?.content;
  if (!content) return "";
  return typeof content === "string" ? content : JSON.stringify(content, null, 2);
};

/** Whether a result is shown outside the collapse (`open` in the renderer config). */
function isShown(activity: ToolActivity): boolean {
  const { open } = renderersFor(activity.name);
  if (!activity.result || !open) return false;
  if (open === true) return true;
  try {
    return (JSON.parse(contentOf(activity)) as { ok?: unknown }).ok === true;
  } catch {
    return false;
  }
}

/** The chart an activity should draw outside the collapse, if any. */
function chartOf(activity: ToolActivity): ChartPayload | null {
  if (renderersFor(activity.name).result !== "chart") return null;
  const artifact = (activity.result?.data as { artifact?: unknown } | undefined)?.artifact;
  return isChartPayload(artifact) ? artifact : null;
}

/** What a decided gate says in place of its buttons. */
function decisionStatus(recorded: RecordedDecision, undecided: number, writes: boolean): string {
  const status = decisionProgress(recorded, undecided, writes);
  return recorded.always ? `always allowed for this task · ${status}` : status;
}

function decisionProgress(recorded: RecordedDecision, undecided: number, writes: boolean): string {
  if (recorded.heldBack)
    return "not run: another call in this step was denied — Cameron will ask again";
  if (recorded.sent)
    return recorded.decision === "allow" ? "sent" : writes ? "nothing was written" : "nothing ran";
  if (undecided === 0) return "ready to send";
  return `waiting for ${undecided} more ${undecided === 1 ? "decision" : "decisions"}`;
}

/** The amber approval gate: in a thread, amber means "this touches money". */
const ApprovalGate = ({
  activity,
  callbacks,
}: {
  activity: ToolActivity;
  callbacks: ToolApprovalCallbacks;
}) => {
  // Decisions live in the hook, per call: one card never decides for its siblings.
  const recorded = callbacks.decisions[activity.callId];
  const batched = callbacks.batchSize > 1;
  // Built-in writes say so; anything else gated is a connected server's tool (MCP).
  const writes = isGatedTool(activity.name);
  const onApproveAlways = callbacks.canAlwaysAllow?.(activity.name)
    ? callbacks.onApproveAlways
    : undefined;

  return (
    <ApprovalCard icon={Lock} label="APPROVAL REQUIRED" tag={activity.name}>
      <div className="px-4 py-4">
        <div className="text-muted-foreground mb-3 text-sm">
          {writes ? (
            <>
              Cameron wants to run a tool that{" "}
              <span className="text-brand-dim font-medium">writes</span> to your data.
            </>
          ) : (
            <>
              Cameron wants to run a tool from a{" "}
              <span className="text-brand-dim font-medium">connected server</span>.
            </>
          )}
        </div>

        {/* Never collapsed — the arguments ARE the thing being approved. */}
        <ToolArgs toolName={activity.name} args={activity.args} gate preview={activity.preview} />

        {recorded ? (
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <span
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-mono text-xs font-semibold tracking-wide ${
                recorded.decision === "allow"
                  ? "bg-brand/15 text-brand-dim"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              {recorded.decision === "allow" ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <X className="h-3.5 w-3.5" />
              )}
              {recorded.decision === "allow" ? "APPROVED" : "DENIED"}
            </span>
            <span className="text-muted-foreground font-mono text-[11px]">
              {decisionStatus(recorded, callbacks.undecided, writes)}
            </span>
            {!recorded.sent && (
              <button
                onClick={() => callbacks.onUndo(activity.callId)}
                className="text-muted-foreground hover:text-foreground ml-auto cursor-pointer font-mono text-[11px] underline underline-offset-2"
              >
                change
              </button>
            )}
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <button
              onClick={() => callbacks.onApprove(activity.callId)}
              className="bg-brand text-brand-foreground hover:bg-brand-bright flex cursor-pointer items-center gap-1.5 rounded-md px-5 py-2 font-mono text-xs font-semibold tracking-wide transition-colors"
            >
              <Check className="h-3.5 w-3.5" />
              APPROVE
            </button>
            {onApproveAlways && (
              <button
                onClick={() => onApproveAlways(activity.callId)}
                title={`Approve, and let ${activity.name} run without asking in this task's runs, this one included. Undo on the task's page.`}
                className="border-brand/50 text-brand-dim hover:bg-brand/10 flex cursor-pointer items-center gap-1.5 rounded-md border px-4 py-2 font-mono text-xs font-semibold tracking-wide transition-colors"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                ALWAYS ALLOW FOR THIS TASK
              </button>
            )}
            <button
              onClick={() => callbacks.onDeny(activity.callId)}
              className="border-border text-muted-foreground hover:bg-accent hover:text-foreground flex cursor-pointer items-center gap-1.5 rounded-md border px-4 py-2 font-mono text-xs font-medium tracking-wide transition-colors"
            >
              <X className="h-3.5 w-3.5" />
              DENY
            </button>
            <span className="text-muted-foreground ml-auto font-mono text-[10px]">
              {batched
                ? "nothing runs until every call here is decided · a denial sends them all back"
                : writes
                  ? "nothing is written until you approve"
                  : "nothing runs until you approve"}
            </span>
          </div>
        )}
      </div>
    </ApprovalCard>
  );
};

/** The expanded detail for one call: its arguments, then whatever came back. */
const ActivityDetail = ({
  activity,
  showArgs = true,
}: {
  activity: ToolActivity;
  /** Off on a shown card: there the result is what the user reviews, and the args are just ids. */
  showArgs?: boolean;
}) => {
  const content = contentOf(activity);
  const gist = activity.result ? summarizeResult(content, activity.name) : null;

  return (
    <div className="min-w-0 space-y-2.5">
      <div className="flex items-baseline gap-2">
        <span className="text-foreground font-mono text-xs font-medium">{activity.name}</span>
        {gist && <span className="text-muted-foreground font-mono text-[11px]">· {gist}</span>}
      </div>

      {showArgs && <ToolArgs toolName={activity.name} args={activity.args} />}

      {activity.result ? (
        <ToolResult toolName={activity.name} content={content} />
      ) : (
        <span className="text-muted-foreground font-mono text-[11px]">
          {activity.isPending
            ? "awaiting approval"
            : activity.elicitation
              ? "waiting for your answer to the server"
              : activity.isUnfinished
                ? "did not finish: the run stopped before this returned"
                : "running…"}
        </span>
      )}
    </div>
  );
};

interface ToolActivityGroupProps {
  activities: ToolActivity[];
  approvalCallbacks?: ToolApprovalCallbacks;
  elicitationCallbacks?: ElicitationCallbacks;
}

export const ToolActivityGroupCard = ({
  activities,
  approvalCallbacks,
  elicitationCallbacks,
}: ToolActivityGroupProps) => {
  const [open, setOpen] = useState(false);

  // Charts and gates escape the collapse; everything else lives behind the toggle. A drawn chart
  // leaves the collapsed list entirely — showing "render_chart · 5 rows" above its own chart is
  // the duplication this refactor removes.
  const charts = activities
    .map((activity) => ({ activity, chart: chartOf(activity) }))
    .filter((c): c is { activity: ToolActivity; chart: ChartPayload } => c.chart !== null);
  const drawn = new Set(charts.map((c) => c.activity.callId));
  const isGated = (a: ToolActivity) => a.isPending && a.isGated;
  const gated = approvalCallbacks ? activities.filter(isGated) : [];
  // A result the user is asked to review (a delete preview) is not machinery either.
  const shown = activities.filter((a) => isShown(a));
  const shownIds = new Set(shown.map((a) => a.callId));
  // A server's question is never collapsed either: the call cannot finish without an answer.
  const asking = elicitationCallbacks ? activities.filter((a) => a.elicitation) : [];
  const askingIds = new Set(asking.map((a) => a.callId));
  const collapsible = activities.filter(
    (a) =>
      !isGated(a) && !drawn.has(a.callId) && !shownIds.has(a.callId) && !askingIds.has(a.callId),
  );

  return (
    // w-full + min-w-0: the card is a direct child of the message list now (it used to sit inside
    // AIMessage's flex column), so nothing else constrains it — without this a wide payload widens
    // the whole thread column.
    <div className="w-full min-w-0 space-y-2">
      {collapsible.length > 0 && (
        <div className="border-border bg-muted/30 rounded-lg border">
          <button
            type="button"
            aria-expanded={open}
            className="focus:ring-brand flex w-full cursor-pointer items-center gap-2 px-4 py-2.5 text-left focus:ring-2 focus:outline-none focus:ring-inset"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? (
              <ChevronDown className="text-muted-foreground h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronRight className="text-muted-foreground h-3.5 w-3.5 shrink-0" />
            )}
            <span className="text-muted-foreground truncate font-mono text-xs">
              {summarizeActivities(collapsible)}
            </span>
          </button>

          {/* min-w-0 + overflow-hidden: without them a wide SQL block or JSON dump stretches the
              card and scrolls the whole PAGE sideways instead of scrolling inside its own box. */}
          {open && (
            <div className="border-border min-w-0 space-y-4 overflow-hidden border-t px-4 py-3.5">
              {collapsible.map((activity) => (
                <ActivityDetail key={activity.callId} activity={activity} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* A chart is the answer — always visible, never behind the toggle, and with no JSON
          receipt underneath it. */}
      {charts.map(({ activity, chart }) => (
        <Chart key={`chart-${activity.callId}`} payload={chart} />
      ))}

      {shown.map((activity) => (
        <div
          key={`shown-${activity.callId}`}
          className="border-border bg-card min-w-0 overflow-hidden rounded-lg border px-4 py-3.5"
        >
          <ActivityDetail activity={activity} showArgs={false} />
        </div>
      ))}

      {gated.map((activity) => (
        <ApprovalGate key={activity.callId} activity={activity} callbacks={approvalCallbacks!} />
      ))}

      {asking.map((activity) => (
        <ElicitationCard
          key={`ask-${activity.elicitation!.interruptId}`}
          elicitation={activity.elicitation!}
          callbacks={elicitationCallbacks!}
        />
      ))}
    </div>
  );
};
