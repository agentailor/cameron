import { createMiddleware } from "langchain";
import { ToolMessage } from "@langchain/core/messages";
import { ANNOUNCED_TOOL_NAMES, pausesFor, requiresApproval } from "./gatedTools";
import { createdTransactionsOf } from "@/lib/tasks/undo";
import { recordedAnswer, uncheckedAnswer, undoneAnswer, writeKeyOf } from "./writeGuard";
import { modelOfCall } from "./modelMark";
import type { Memory } from "@/types/memory";
import type {
  MemorySnapshot,
  NewWriteRecord,
  RecordedCall,
  UndoTarget,
  WriteBefore,
  WriteOrigin,
} from "@/types/writeRecord";

export interface WriteRecorderOptions {
  origin: WriteOrigin;
  /** The task or email run; null in chat. */
  runId: string | null;
  /** Used when the call's own config carries no thread id. */
  threadId?: string | null;
  /** The run's grants, the same list the approval gate gets. */
  preApproved: readonly string[];
  /** Calls the owner approved in this turn: approved, even if their tool is now granted. */
  approvedCallIds?: readonly string[];
  record(write: NewWriteRecord): Promise<unknown>;
  /** What this call returned when it already ran in this thread; null when it didn't. */
  recorded(threadId: string, toolCallId: string): Promise<RecordedCall | null>;
  /** Frees an undone write's call, so running it again can be recorded. */
  release(recordId: string): Promise<unknown>;
  /** The rows' current versions; missing ids are absent. */
  versionsOf(ids: string[]): Promise<UndoTarget[]>;
  /** The memories with these ids, as they are now; missing ids are absent. */
  memoriesOf(ids: string[]): Promise<MemorySnapshot[]>;
  log?: (line: string) => void;
}

/** The result as the model saw it: parsed JSON, else the text; null for a non-message result. */
export function payloadOf(result: unknown): unknown {
  if (!ToolMessage.isInstance(result)) return null;
  const content = result.content;
  if (typeof content !== "string") return content;
  try {
    return JSON.parse(content);
  } catch {
    return content;
  }
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** A memory as the record keeps it. */
export function snapshotOf(m: Memory): MemorySnapshot {
  return {
    id: m.id,
    title: m.title,
    content: m.content,
    sourceThreadId: m.sourceThreadId,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  };
}

const isMemoryWrite = (name: string) => (ANNOUNCED_TOOL_NAMES as readonly string[]).includes(name);

/** The memory ids a call is about to change: `forget`'s ids, `remember`'s `replaces`. */
function memoryIdsAt(name: string, args: unknown): string[] {
  const a = obj(args);
  if (name === "forget") return strings(a.ids);
  return typeof a.replaces === "string" ? [a.replaces] : [];
}

/**
 * Records every write once the call returns: a gated call (granted or approved, in chat, a task
 * run or an email run) and every `remember` / `forget` that changed something. Installed
 * outermost, so it sees the result the model sees. A call its thread already recorded is answered
 * from that record instead of running again (writeGuard.ts). A failure to record is logged, never thrown:
 * the write already happened, and failing the run would retry it. See docs/TASKS.md.
 */
export function writeRecorderMiddleware(options: WriteRecorderOptions) {
  const preApproved: ReadonlySet<string> = new Set(options.preApproved);
  const approvedNow: ReadonlySet<string> = new Set(options.approvedCallIds ?? []);
  const log = options.log ?? ((line: string) => console.error(line));
  return createMiddleware({
    name: "WriteRecorder",
    wrapToolCall: async (request, handler) => {
      const { name, id, args } = request.toolCall;
      const memory = isMemoryWrite(name);
      if (!memory && !requiresApproval(name)) return handler(request);

      const threadId =
        (request.runtime?.configurable?.thread_id as string | undefined) ??
        options.threadId ??
        null;
      const key = writeKeyOf(id, request.state?.messages);
      if (threadId && key) {
        try {
          const before = await options.recorded(threadId, key);
          if (before?.undone && approvedNow.has(id ?? "")) {
            // Undone, then approved again: the owner wants it written.
            await options.release(before.id);
          } else if (before?.undone) {
            log(
              `[writes] ${name} ran as ${key} in thread ${threadId} and was undone; not run again`,
            );
            return undoneAnswer(request.toolCall);
          } else if (before) {
            log(`[writes] ${name} already ran as ${key} in thread ${threadId}; not run again`);
            return recordedAnswer(request.toolCall, before);
          }
        } catch (error) {
          log(`[writes] could not check whether ${name} already ran: ${String(error)}`);
          return uncheckedAnswer(request.toolCall);
        }
      }

      // A memory the call replaces or deletes is read first: afterwards it is gone or changed.
      let previous: MemorySnapshot[] = [];
      if (memory) {
        try {
          const wanted = memoryIdsAt(name, args);
          if (wanted.length > 0) previous = await options.memoriesOf(wanted);
        } catch (error) {
          log(`[writes] could not read the memories ${name} changes: ${String(error)}`);
        }
      }

      const result = await handler(request);
      try {
        const payload = payloadOf(result);
        const base = {
          origin: options.origin,
          runId: options.runId,
          threadId,
          toolCallId: key ?? "",
          tool: name,
          args: args ?? {},
          result: payload,
          model: modelOfCall(request.state?.messages, id),
        };
        if (memory) {
          const recorded = await memoryRecord(name, payload, previous, options);
          if (recorded) await options.record({ ...base, allowance: "ungated", ...recorded });
          return result;
        }
        const ids = createdTransactionsOf(name, payload);
        const targets = ids.length > 0 ? await options.versionsOf(ids) : null;
        await options.record({
          ...base,
          allowance:
            approvedNow.has(id ?? "") || pausesFor(name, preApproved) ? "approved" : "granted",
          targets: targets && targets.length > 0 ? targets : null,
          before: null,
        });
      } catch (error) {
        log(`[writes] could not record ${name}: ${String(error)}`);
      }
      return result;
    },
  });
}

/** What a memory write changed, or null when it changed nothing (a refusal, a miss). */
async function memoryRecord(
  name: string,
  payload: unknown,
  previous: MemorySnapshot[],
  options: WriteRecorderOptions,
): Promise<{ targets: UndoTarget[] | null; before: WriteBefore | null } | null> {
  const result = obj(payload);
  if (result.ok !== true) return null;

  if (name === "forget") {
    const gone = new Set(
      (Array.isArray(result.forgotten) ? result.forgotten : []).map((m) => obj(m).id),
    );
    const memories = previous.filter((m) => gone.has(m.id));
    return { targets: null, before: memories.length > 0 ? { memories } : null };
  }

  const saved = obj(result.memory);
  if (typeof saved.id !== "string") return null;
  if (result.replaced === true) {
    // Replaced in place: the old text is kept, and there is no undo for it.
    const was = previous.find((m) => m.id === saved.id);
    return { targets: null, before: was ? { memories: [was] } : null };
  }
  const [created] = await options.memoriesOf([saved.id]);
  return {
    targets: created ? [{ id: created.id, version: created.updatedAt }] : null,
    before: null,
  };
}
