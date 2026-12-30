"use client";

import React, { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Check, CheckCheck, X } from "lucide-react";
import type {
  ElicitationCallbacks,
  QuestionCallbacks,
  RecordedDecision,
  ToolApprovalCallbacks,
} from "@/types/message";
import { ElicitationCard } from "./ElicitationCard";
import { QuestionCard } from "./QuestionCard";
import { BoldOnlyText } from "./ui/boldOnlyText";
import type { ToolActivity } from "@/services/toolActivity";
import { summarizeActivities, summarizeResult } from "@/services/toolSummary";
import { ToolArgs, ToolResult, renderersFor } from "./toolRenderers";
import { Chart } from "./charts/Chart";
import { ModelName } from "./ui/ModelName";
import type { ModelRef } from "@/types/model";
import { isGatedTool } from "@/lib/agent/gatedTools";
import {
  ApprovalCard,
  DecisionRecord,
  DenyReasonForm,
  decisionButton,
  recordLink,
  quietDecisionButton,
} from "./ui/approvalCard";
import type { ChartPayload } from "./charts/types";

/**
 * One card for a run of tool calls. A call and its result are ONE operation, so they render
 * together — the split across two components was inherited from the template and cost two
 * full-width cards per call.
 *
 * Collapsed by default: for most tools the arguments and the payload are machinery, not answers.
 * Four things are never hidden, because hiding them would hide the product:
 *   - a GATED call's arguments (a built-in write or any MCP tool) — you cannot approve what
 *     you cannot read;
 *   - a QUESTION, a server's or Cameron's own — the call can't finish without an answer;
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

/** The model that read a document, sent beside the result (tools/documents.ts). */
function readerOf(activity: ToolActivity): ModelRef | null {
  const artifact = (activity.result?.data as { artifact?: { readBy?: ModelRef } } | undefined)
    ?.artifact;
  return artifact?.readBy ?? null;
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

/** The approval gate: a soft amber tile until decided, then a plain record row. */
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
  // Deny opens the optional reason; backing out returns focus to the Deny button.
  const [denying, setDenying] = useState(false);
  const denyButton = useRef<HTMLButtonElement>(null);
  const wasDenying = useRef(false);
  useEffect(() => {
    if (wasDenying.current && !denying) denyButton.current?.focus();
    wasDenying.current = denying;
  }, [denying]);

  // Nothing left to decide. A sent decision still says so: a denied call's marker outlives it.
  if (activity.isReplaced && !recorded?.sent) {
    return (
      <DecisionRecord
        ok={false}
        label="Not run"
        detail={
          <>
            <span className="font-mono text-xs">{activity.name}</span> · you sent a message instead
          </>
        }
      />
    );
  }

  if (recorded) {
    const allowed = recorded.decision === "allow";
    return (
      <DecisionRecord
        ok={allowed && !recorded.heldBack}
        label={recorded.heldBack ? "Approved, not run" : allowed ? "Approved" : "Denied"}
        note={allowed ? undefined : recorded.reason}
        detail={
          <>
            <span className="font-mono text-xs">{activity.name}</span> ·{" "}
            {decisionStatus(recorded, callbacks.undecided, writes)}
          </>
        }
      >
        {!recorded.sent && (
          <button
            type="button"
            onClick={() => callbacks.onUndo(activity.callId)}
            aria-label={`Change the decision on ${activity.name}`}
            className={recordLink}
          >
            change
          </button>
        )}
      </DecisionRecord>
    );
  }

  return (
    <ApprovalCard
      kind="approve"
      title="Approval needed"
      detail={
        <>
          {writes ? "Cameron wants to write to your data" : "A tool from a connected server"} ·{" "}
          <span className="font-mono">{activity.name}</span>
        </>
      }
    >
      {activity.releaseChange && (
        <p className="text-decision-foreground m-0 text-xs">
          Asked on v{activity.releaseChange.askedOn}, you&apos;re on v
          {activity.releaseChange.current}
        </p>
      )}
      {/* Never collapsed — the arguments ARE the thing being approved. */}
      <ToolArgs toolName={activity.name} args={activity.args} gate preview={activity.preview} />

      {denying ? (
        <DenyReasonForm
          onDeny={(reason) => {
            wasDenying.current = false;
            setDenying(false);
            callbacks.onDeny(activity.callId, reason);
          }}
          onCancel={() => setDenying(false)}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => callbacks.onApprove(activity.callId)}
            className={decisionButton}
          >
            <Check className="h-3.5 w-3.5" aria-hidden />
            Approve
          </button>
          {onApproveAlways && (
            <button
              type="button"
              onClick={() => onApproveAlways(activity.callId)}
              title={
                callbacks.alwaysAllowScope === "chat"
                  ? `Approve, and let ${activity.name} run without asking in chat from your next message. Undo under Settings → What Cameron can do.`
                  : `Approve, and let ${activity.name} run without asking in this task's runs, this one included. Undo on the task's page.`
              }
              className={quietDecisionButton}
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden />
              {callbacks.alwaysAllowScope === "chat"
                ? "Always allow in chat"
                : "Always allow for this task"}
            </button>
          )}
          <button
            ref={denyButton}
            type="button"
            onClick={() => setDenying(true)}
            className={quietDecisionButton}
          >
            <X className="h-3.5 w-3.5" aria-hidden />
            Deny
          </button>
          <span className="text-decision-foreground ml-auto text-xs">
            {batched
              ? "nothing runs until every call here is decided · a denial sends them all back"
              : writes
                ? "nothing is written until you approve"
                : "nothing runs until you approve"}
          </span>
        </div>
      )}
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
  const reader = readerOf(activity);

  return (
    <div className="min-w-0 space-y-2.5">
      <div className="flex items-baseline gap-2">
        <span className="text-foreground font-mono text-xs font-medium">{activity.name}</span>
        {gist && <span className="text-muted-foreground font-mono text-[11px]">· {gist}</span>}
        {reader && (
          <span className="text-muted-foreground font-mono text-[11px]">
            · read by <ModelName model={reader} />
          </span>
        )}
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
              : activity.question
                ? "waiting for your answer"
                : activity.isReplaced
                  ? "not run: you sent a message instead"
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
  questionCallbacks?: QuestionCallbacks;
}

/** A question the owner answered with a message instead of on its card. */
const UnansweredQuestion = ({ activity }: { activity: ToolActivity }) => {
  const { question } = activity.args as { question?: unknown };
  return (
    <DecisionRecord
      ok={false}
      label="Not answered"
      detail={
        <>
          {typeof question === "string" && (
            <>
              <BoldOnlyText as="span" text={question} className="" /> ·{" "}
            </>
          )}
          you sent a message instead
        </>
      }
    />
  );
};

export const ToolActivityGroupCard = ({
  activities,
  approvalCallbacks,
  elicitationCallbacks,
  questionCallbacks,
}: ToolActivityGroupProps) => {
  const [open, setOpen] = useState(false);

  // Charts and gates escape the collapse; everything else lives behind the toggle. A drawn chart
  // leaves the collapsed list entirely — showing "render_chart · 5 rows" above its own chart is
  // the duplication this refactor removes.
  const charts = activities
    .map((activity) => ({ activity, chart: chartOf(activity) }))
    .filter((c): c is { activity: ToolActivity; chart: ChartPayload } => c.chart !== null);
  const drawn = new Set(charts.map((c) => c.activity.callId));
  const isGated = (a: ToolActivity) => (a.isPending || a.isReplaced) && a.isGated;
  const gated = approvalCallbacks ? activities.filter(isGated) : [];
  // A result the user is asked to review (a delete preview) is not machinery either.
  const shown = activities.filter((a) => isShown(a));
  const shownIds = new Set(shown.map((a) => a.callId));
  // A server's question is never collapsed either: the call cannot finish without an answer.
  const asking = elicitationCallbacks ? activities.filter((a) => a.elicitation) : [];
  const questions = questionCallbacks ? activities.filter((a) => a.question) : [];
  const unanswered = activities.filter((a) => a.isReplaced && a.name === "ask_owner");
  const askingIds = new Set([...asking, ...questions, ...unanswered].map((a) => a.callId));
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

      {questions.map((activity) => (
        <QuestionCard
          key={`question-${activity.question!.interruptId}`}
          pending={activity.question!}
          callbacks={questionCallbacks!}
        />
      ))}

      {unanswered.map((activity) => (
        <UnansweredQuestion key={`unanswered-${activity.callId}`} activity={activity} />
      ))}
    </div>
  );
};
