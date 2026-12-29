/** The `GET /api/activity` wire shape. Type imports only, so client components can use them. */
import type { ModelMark } from "./model";
import type { TaskRunStatus } from "./task";
import type { WriteAllowance, WriteOrigin } from "./writeRecord";

/** Where an entry started, as the filter names it. */
export type ActivitySource = "all" | "chat" | "task" | "email";

export interface ActivityAmount {
  value: number;
  /** Upper-case ISO code. */
  currency: string;
  direction: "expense" | "income";
}

/** Where a write came from: its chat or run, in words, and a link unless it is gone. */
export interface ActivityFrom {
  label: string;
  href: string | null;
}

export interface ActivityWrite {
  kind: "write";
  id: string;
  /** ISO time. */
  at: string;
  origin: WriteOrigin;
  tool: string;
  /** What it did, in plain words, without the amount. */
  summary: string;
  /** Only when the record honestly has one. */
  amount: ActivityAmount | null;
  allowance: WriteAllowance;
  /** A connected server's tool: whatever it wrote is outside Cameron. */
  external: boolean;
  from: ActivityFrom;
  /** `available`: the owner can undo it. `undone`: already undone. `none`: not in the catalog. */
  undo: "available" | "undone" | "none";
  undoneAt: string | null;
  /** The model that asked for the call; null when unknown. */
  model: ModelMark | null;
}

export interface ActivityRun {
  kind: "run";
  id: string;
  /** ISO time the run started. */
  at: string;
  /** What started it: a task, or a message on a channel. */
  source: "task" | "channel";
  title: string;
  status: TaskRunStatus;
  pauseReason: string | null;
  error: string | null;
  /** The run's last agent message with text, saved when it settled. */
  summary: string | null;
  href: string;
}

export type ActivityItem = ActivityWrite | ActivityRun;

export interface ActivityResponse {
  items: ActivityItem[];
  /** Pass back as `cursor` for the next page; null on the last one. */
  nextCursor: string | null;
  /** The owner's IANA zone: every time on the page is shown in it. */
  timezone: string;
}

/** A write with the chat and run it names, when they still exist. Repository output. */
export interface ActivityWriteRow {
  record: import("./writeRecord").WriteRecord;
  thread: { title: string } | null;
  run: { taskName: string; sourceKind: "task" | "channel" } | null;
}
