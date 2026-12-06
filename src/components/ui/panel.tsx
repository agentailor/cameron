import type { ReactNode } from "react";
import type { TaskRunStatus } from "@/types/task";

/**
 * The app's page style: everything sits on the paper ground; a border or fill marks a separate
 * thing you act on. Sections are a small mono label plus content. See docs/UI.md.
 */

/** Small mono uppercase label: section titles, field groups. */
export const monoLabel = "font-mono text-[11px] font-medium tracking-[0.12em] uppercase";

/** A list row in a section: a hairline above, a fill on hover. */
export const panelRow =
  "border-border border-t px-3.5 py-3 transition-colors hover:bg-surface-warm rounded-md";

/** A block in a section that isn't a list row (a form, a note): the hairline, no hover. */
export const panelBlock = "border-border border-t px-3.5 py-3";

/** Column labels of a table: plain grey words, no header band. */
export const columnLabel = "text-muted-foreground px-3.5 pb-2 text-left text-xs font-medium";

/** The width every page's content shares. */
const COLUMN = "mx-auto w-full max-w-[1040px]";

/** A page's title and one line about it, on the paper. */
export const PageBar = ({
  title,
  meta,
  action,
}: {
  title: ReactNode;
  meta?: ReactNode;
  /** The page's one primary button, right of the title. */
  action?: ReactNode;
}) => (
  <header className="px-4 pt-7 md:px-8">
    <div className={`${COLUMN} flex flex-wrap items-start gap-x-6 gap-y-3`}>
      <div className="min-w-0 flex-1">
        <h1 className="text-foreground m-0 text-[22px] leading-tight font-semibold tracking-[-0.01em]">
          {title}
        </h1>
        {meta && <div className="text-muted-foreground mt-1.5 text-[13px]">{meta}</div>}
      </div>
      {action}
    </div>
  </header>
);

/** The scrolling body of a page, sections stacked in one column. */
export const PageBody = ({ children }: { children: ReactNode }) => (
  <div className="px-4 pt-8 pb-10 md:px-8">
    <div className={`${COLUMN} flex flex-col gap-10`}>{children}</div>
  </div>
);

/** A section: its label, then content. Content bleeds into the gutter so row fills line up. */
export const Panel = ({
  id,
  label,
  aside,
  note,
  children,
}: {
  /** Prefix for the label's id; the section is labelled by it. */
  id: string;
  label: string;
  /** Right of the label: a count, a scope. */
  aside?: ReactNode;
  /** A footnote under the content. */
  note?: ReactNode;
  children: ReactNode;
}) => (
  <section aria-labelledby={`${id}-label`} className="min-w-0">
    <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
      <h2 id={`${id}-label`} className={`text-muted-foreground m-0 ${monoLabel}`}>
        {label}
      </h2>
      {aside && <span className="text-muted-foreground ml-auto text-xs">{aside}</span>}
    </div>
    <div className="-mx-3.5">{children}</div>
    {note && <div className="text-muted-foreground pt-3 text-xs leading-relaxed">{note}</div>}
  </section>
);

export type StatusTone = "ok" | "waiting" | "failed" | "running" | "idle";

const DOT: Record<StatusTone, string> = {
  ok: "bg-term-green",
  waiting: "bg-brand",
  failed: "bg-destructive",
  running: "bg-foreground animate-pulse",
  idle: "bg-faint",
};

const TEXT: Record<StatusTone, string> = {
  ok: "text-foreground/80",
  waiting: "text-decision-foreground",
  failed: "text-destructive",
  running: "text-foreground/80",
  idle: "text-muted-foreground",
};

export const StatusDot = ({ tone }: { tone: StatusTone }) => (
  <span aria-hidden className={`block h-1.5 w-1.5 shrink-0 rounded-full ${DOT[tone]}`} />
);

/** A dot and its words. Waiting is a soft amber pill: the only status that stops on the owner. */
export const Status = ({ tone, children }: { tone: StatusTone; children: ReactNode }) => (
  <span
    className={`inline-flex items-center gap-1.5 text-xs whitespace-nowrap ${TEXT[tone]} ${
      tone === "waiting" ? "bg-decision h-[22px] rounded-full px-2.5 font-medium" : ""
    }`}
  >
    <StatusDot tone={tone} />
    {children}
  </span>
);

export const RUN_STATUS: Record<TaskRunStatus, { tone: StatusTone; label: string }> = {
  running: { tone: "running", label: "Running" },
  paused: { tone: "waiting", label: "Waiting for you" },
  done: { tone: "ok", label: "Done" },
  failed: { tone: "failed", label: "Failed" },
};

/** A small pill. `waiting` is amber, so only for something that stops on the owner. */
export const tagClass = (tone: "neutral" | "waiting" = "neutral") =>
  `inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 text-xs whitespace-nowrap ${
    tone === "waiting"
      ? "bg-decision text-decision-foreground font-medium"
      : "bg-surface-warm text-foreground/80"
  }`;
