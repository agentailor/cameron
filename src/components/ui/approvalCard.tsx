import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check, Hourglass, Lock, X } from "lucide-react";
import { MAX_DENY_REASON } from "@/lib/agent/denyReason";

/**
 * Everything that stops on the owner: an approval, a question, a run waiting for them. A soft
 * amber tile with an icon chip (lock = approve, ? = answer); once decided it is a plain record
 * row, so amber only ever means "waiting on you". See docs/UI.md.
 */

export type DecisionKind = "approve" | "answer" | "review";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground";

/** The main action of a decision: an amber pill. */
export const decisionButton = `bg-brand text-brand-foreground hover:bg-brand-bright inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-[18px] text-[13px] font-semibold transition-colors disabled:cursor-default disabled:opacity-50 ${focusRing}`;

/** Any other choice on a decision: a cream pill. */
export const quietDecisionButton = `bg-decision-surface text-foreground hover:bg-card inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-4 text-[13px] font-medium transition-colors disabled:cursor-default disabled:opacity-50 ${focusRing}`;

/** A small text action on a tile: change, decline, dismiss. */
export const decisionLink = `text-decision-foreground hover:text-foreground cursor-pointer rounded-sm text-xs underline underline-offset-2 disabled:cursor-default disabled:opacity-50 ${focusRing}`;

/** The same on a record row, outside the tile. */
export const recordLink = `text-muted-foreground hover:text-foreground cursor-pointer rounded-sm text-xs underline underline-offset-2 ${focusRing}`;

/** A field inside a tile: the arguments, the server's message, an option. */
export const decisionField = "bg-decision-surface rounded-xl px-3.5 py-3";

/** The tile's icon. Hidden from screen readers: the title beside it says what it is. */
export const DecisionChip = ({ kind }: { kind: DecisionKind }) => (
  <span
    aria-hidden
    className="bg-brand/20 text-brand-dim flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] text-base font-bold"
  >
    {kind === "approve" ? (
      <Lock className="h-[15px] w-[15px]" />
    ) : kind === "answer" ? (
      "?"
    ) : (
      <Hourglass className="h-[15px] w-[15px]" />
    )}
  </span>
);

/** The card for one decision. `decision` lets inner renderers switch to the cream surface. */
export const ApprovalCard = ({
  kind,
  title,
  detail,
  children,
}: {
  kind: DecisionKind;
  title: ReactNode;
  /** Under the title: who asks, the tool, a count. */
  detail?: ReactNode;
  children: ReactNode;
}) => {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="decision bg-decision flex min-w-0 flex-col gap-3.5 rounded-2xl p-4 sm:p-[18px]"
    >
      <div className="flex items-center gap-2.5">
        <DecisionChip kind={kind} />
        <div className="min-w-0">
          <h3 id={id} className="text-foreground m-0 text-sm font-semibold break-words">
            {title}
          </h3>
          {detail && <div className="text-decision-foreground text-xs break-words">{detail}</div>}
        </div>
      </div>
      {children}
    </section>
  );
};

/**
 * Deny with an optional reason, inside the tile: the note goes to the agent with the denial.
 * Escape backs out; Ctrl/Cmd+Enter denies. Blank is a plain denial.
 */
export const DenyReasonForm = ({
  onDeny,
  onCancel,
}: {
  onDeny: (reason: string | undefined) => void;
  onCancel: () => void;
}) => {
  const id = useId();
  const [reason, setReason] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus(), []);
  const submit = () => onDeny(reason.trim() || undefined);
  const left = MAX_DENY_REASON - reason.length;

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label htmlFor={id} className="text-foreground text-xs font-medium">
        Why not?{" "}
        <span className="text-decision-foreground font-normal">optional, Cameron reads it</span>
      </label>
      <textarea
        id={id}
        ref={field}
        rows={2}
        value={reason}
        maxLength={MAX_DENY_REASON}
        placeholder="e.g. Wrong category, it's Groceries"
        onChange={(e) => setReason(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            submit();
          }
        }}
        className={`${decisionField} text-foreground placeholder:text-decision-foreground block w-full resize-y text-sm leading-relaxed ${focusRing}`}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={quietDecisionButton}>
          <X className="h-3.5 w-3.5" aria-hidden />
          Deny
        </button>
        <button type="button" onClick={onCancel} className={decisionLink}>
          back
        </button>
        {left <= 100 && (
          <span aria-live="polite" className="text-decision-foreground ml-auto text-xs">
            {left} {left === 1 ? "character" : "characters"} left
          </span>
        )}
      </div>
    </form>
  );
};

/** A decision once made: a plain row, no fill. */
export const DecisionRecord = ({
  ok,
  label,
  detail,
  note,
  children,
}: {
  /** Approved or answered (a check), or denied or declined (a cross). */
  ok: boolean;
  label: ReactNode;
  detail?: ReactNode;
  /** Under the row, as plain text: a denial's reason. */
  note?: string;
  /** Trailing: a `change` link while it can still be changed. */
  children?: ReactNode;
}) => (
  <div className="border-border flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-y py-3 text-[13px]">
    <span
      aria-hidden
      className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full ${
        ok ? "bg-term-green/20 text-foreground" : "bg-destructive/10 text-destructive"
      }`}
    >
      {ok ? (
        <Check className="h-3 w-3" strokeWidth={3} />
      ) : (
        <X className="h-3 w-3" strokeWidth={3} />
      )}
    </span>
    <span className="text-foreground font-medium">{label}</span>
    {detail && <span className="text-muted-foreground min-w-0 break-words">{detail}</span>}
    {children && <span className="ml-auto">{children}</span>}
    {note && (
      <p className="text-muted-foreground m-0 basis-full pl-[34px] break-words whitespace-pre-wrap">
        Your reason: “{note}”
      </p>
    )}
  </div>
);

/** A heading for a list of what waits on the owner: an amber dot, the words, an ink count. */
export const WaitingHeading = ({
  id,
  label,
  count,
  children,
}: {
  id: string;
  label: string;
  count: number;
  /** Right of the heading. */
  children?: ReactNode;
}) => (
  <div className="flex flex-wrap items-center gap-2.5">
    <span
      aria-hidden
      className="bg-brand block h-2 w-2 rounded-full shadow-[0_0_0_4px_var(--brand-soft)]"
    />
    <h2 id={id} className="text-foreground m-0 text-[15px] font-semibold">
      {label}
    </h2>
    <span className="bg-foreground text-background inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full px-[7px] text-xs font-semibold">
      {count}
    </span>
    {children}
  </div>
);

/** One item in such a list: its own soft amber tile. */
export const DecisionTile = ({
  kind,
  title,
  meta,
  children,
  action,
}: {
  kind: DecisionKind;
  title: ReactNode;
  meta?: ReactNode;
  /** Under the meta line: a summary. */
  children?: ReactNode;
  /** A pill link or button, right of the text. */
  action: ReactNode;
}) => (
  <li className="bg-decision flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2.5 rounded-[14px] px-4 py-3.5">
    <DecisionChip kind={kind} />
    <div className="min-w-0 flex-[999_1_260px]">
      <div className="text-foreground text-sm font-medium break-words">{title}</div>
      {meta && <div className="text-decision-foreground mt-0.5 text-xs">{meta}</div>}
      {children}
    </div>
    {action}
  </li>
);
