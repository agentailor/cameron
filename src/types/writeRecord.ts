/** The record of every write Cameron made. Type imports only, so client components can use them. */
import type { ModelMark } from "./model";

/** What started the write. */
export type WriteOrigin = "chat" | "task" | "email";

/**
 * How it was allowed. `granted`: ran without asking. `approved`: the owner approved it.
 * `ungated`: a tool that never asks (the memory tools).
 */
export type WriteAllowance = "granted" | "approved" | "ungated";

/** A row an undo would delete, at its version right after the write. */
export interface UndoTarget {
  id: string;
  version: string;
}

/** A memory as it was, kept so a `forget` can put it back. Dates are ISO text. */
export interface MemorySnapshot {
  id: string;
  title: string;
  content: string;
  sourceThreadId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What a write replaced or deleted. */
export interface WriteBefore {
  memories: MemorySnapshot[];
}

export interface WriteRecord {
  id: string;
  origin: WriteOrigin;
  /** The task or email run it belongs to; null for a chat write. */
  runId: string | null;
  threadId: string | null;
  toolCallId: string;
  tool: string;
  allowance: WriteAllowance;
  args: unknown;
  /** The tool's result as the model saw it: parsed JSON, else the text. */
  result: unknown;
  /** Null for a tool with no undo, or a write that created nothing. */
  targets: UndoTarget[] | null;
  /** Null unless the write replaced or deleted something an undo restores. */
  before: WriteBefore | null;
  /** The model that asked for the call; null when unknown. */
  model: ModelMark | null;
  createdAt: Date;
  undoneAt: Date | null;
}

/** A write reduced to what counting it needs (Home). */
export interface WriteRecordOutline {
  runId: string;
  tool: string;
  allowance: WriteAllowance;
  /** Only the result's `ok` and `error` fields. */
  result: { ok?: unknown; error?: unknown };
}

export type NewWriteRecord = Omit<WriteRecord, "id" | "createdAt" | "undoneAt">;

/** The record of a call that already ran in its thread. */
export interface RecordedCall {
  id: string;
  result: unknown;
  /** The owner undid it since. */
  undone: boolean;
}

/** One row of the run page's "Written by this run". */
export interface WriteRecordView {
  id: string;
  tool: string;
  origin: WriteOrigin;
  allowance: WriteAllowance;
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
  /** The model that asked for the call; null when unknown. */
  model: ModelMark | null;
  args: unknown;
  result: unknown;
}
