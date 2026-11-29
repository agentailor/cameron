/** A task run's recorded writes. Type imports only, so client components can use them. */

/** `granted`: ran without asking. `approved`: the owner approved it on the run page. */
export type RunWriteSource = "granted" | "approved";

/** A row an undo would delete, at its version right after the write. */
export interface UndoTarget {
  id: string;
  version: string;
}

export interface RunWrite {
  id: string;
  runId: string;
  toolCallId: string;
  tool: string;
  source: RunWriteSource;
  args: unknown;
  /** The tool's result as the model saw it: parsed JSON, else the text. */
  result: unknown;
  /** Null for a tool with no undo, or a write that created nothing. */
  targets: UndoTarget[] | null;
  createdAt: Date;
  undoneAt: Date | null;
}

/** A write reduced to what counting it needs (Home). */
export interface RunWriteOutline {
  runId: string;
  source: RunWriteSource;
  /** Only the result's `ok` and `error` fields. */
  result: { ok?: unknown; error?: unknown };
}

export type NewRunWrite = Omit<RunWrite, "id" | "createdAt" | "undoneAt">;

/** One row of the run page's "Written by this run". */
export interface RunWriteView {
  id: string;
  tool: string;
  source: RunWriteSource;
  /** A connected server's tool: whatever it wrote is outside Cameron. */
  external: boolean;
  /** What it did, in plain words. */
  summary: string;
  /** False when the tool reported a failure; nothing to undo then. */
  ok: boolean;
  /** The failure the tool reported, when `ok` is false. */
  error: string | null;
  at: string;
  /** `available`: the owner can undo it. `undone`: already undone. `none`: not in the catalog. */
  undo: "available" | "undone" | "none";
  undoneAt: string | null;
  args: unknown;
  result: unknown;
}
