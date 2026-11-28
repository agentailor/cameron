import type { ReactNode } from "react";
import type { TaskRunStatus } from "@/types/task";

/**
 * The app's panel style: paper ground, white panels with a small mono label, ink accents.
 * See docs/UI.md.
 */

/** Small mono uppercase label: panel titles, table heads, field groups. */
export const monoLabel = "font-mono text-[11px] font-semibold tracking-[0.14em] uppercase";

/** A row inside a panel; rows divide themselves. */
export const panelRow = "border-border/70 border-t px-3.5 py-3 first:border-t-0";

/** Under the header: a page's title and one line about it. */
export const PageBar = ({ title, meta }: { title: ReactNode; meta?: ReactNode }) => (
  <div className="border-border/70 bg-card/60 flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-3 md:px-7">
    <h1 className="text-foreground text-[15px] font-semibold">{title}</h1>
    {meta && <span className="text-muted-foreground text-xs">{meta}</span>}
  </div>
);

/** The scrolling body of a page, panels stacked in one column. */
export const PageBody = ({ children }: { children: ReactNode }) => (
  <div className="px-4 pt-5 pb-8 md:px-7">
    <div className="mx-auto flex max-w-[1040px] flex-col gap-4">{children}</div>
  </div>
);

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
  /** A footnote strip under the content. */
  note?: ReactNode;
  children: ReactNode;
}) => (
  <section
    aria-labelledby={`${id}-label`}
    className="border-border bg-card overflow-hidden rounded-lg border"
  >
    <div className="border-border/70 flex items-center gap-2 border-b px-3.5 py-2.5">
      <h2 id={`${id}-label`} className={`text-foreground/80 ${monoLabel}`}>
        {label}
      </h2>
      {aside && <span className="text-muted-foreground ml-auto text-xs">{aside}</span>}
    </div>
    {children}
    {note && (
      <div className="border-border/70 bg-background/50 text-muted-foreground border-t px-3.5 py-2.5 text-xs">
        {note}
      </div>
    )}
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
  waiting: "text-brand-dim",
  failed: "text-destructive",
  running: "text-foreground/80",
  idle: "text-muted-foreground",
};

export const StatusDot = ({ tone }: { tone: StatusTone }) => (
  <span aria-hidden className={`block h-1.5 w-1.5 shrink-0 rounded-full ${DOT[tone]}`} />
);

/** A dot and its words, coloured together. */
export const Status = ({ tone, children }: { tone: StatusTone; children: ReactNode }) => (
  <span className={`inline-flex items-center gap-1.5 text-xs whitespace-nowrap ${TEXT[tone]}`}>
    <StatusDot tone={tone} />
    {children}
  </span>
);

export const RUN_STATUS: Record<TaskRunStatus, { tone: StatusTone; label: string }> = {
  running: { tone: "running", label: "running" },
  paused: { tone: "waiting", label: "waiting for you" },
  done: { tone: "ok", label: "done" },
  failed: { tone: "failed", label: "failed" },
};

/** Small mono tag. `waiting` is amber, so only for something that stops on the owner. */
export const tagClass = (tone: "neutral" | "waiting" = "neutral") =>
  `inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-[0.06em] ${
    tone === "waiting"
      ? "border-brand bg-brand/10 text-brand-dim border"
      : "bg-surface-warm text-foreground/80"
  }`;
