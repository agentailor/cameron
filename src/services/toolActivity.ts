import type { AIMessageData, BasicMessageData, MessageResponse, ToolCall } from "@/types/message";
import type { PendingElicitation } from "@/lib/mcp/elicitation";
import type { PendingQuestion } from "@/lib/questions/ownerQuestion";
import type { ReleaseChange } from "@/lib/agent/release";
import { requiresApproval } from "@/lib/agent/gatedTools";
import { isNewMark, sameModel } from "@/lib/agent/modelMark";
import type { ModelMark } from "@/types/model";
import { linkPreviews } from "./editPreview";
import { linkDocumentReadings } from "./documentPreview";
import {
  getMessageContent,
  getPendingToolCallIds,
  getToolCalls,
  isToolMessage,
} from "./messageUtils";

/**
 * Pairs each tool CALL with the RESULT that answers it, so one operation renders as one card.
 *
 * The wire delivers them as two separate messages — the call on an AI message, the result as its
 * own `tool` message — which is why the UI used to draw two. Pairing is by `tool_call_id`, never
 * by adjacency: results arrive when they resolve, and a paused call never gets one at all.
 */

/** One tool call and whatever is known about its outcome. */
export interface ToolActivity {
  callId: string;
  name: string;
  args: Record<string, unknown>;
  /** The result message, or null while the call is still running or awaiting approval. */
  result: MessageResponse | null;
  /** Held at the approval gate: the user must decide before anything runs. */
  isPending: boolean;
  /** No result, not pending, and nothing is running: the run stopped before the call returned. */
  isUnfinished: boolean;
  /** Was waiting on the owner (an approval, or `ask_owner`) when they sent a message instead. */
  isReplaced: boolean;
  /** Pauses for approval, per `requiresApproval`: built-in writes and every MCP tool. */
  isGated: boolean;
  /** The pause was asked on another release than the one running now. Pending calls only. */
  releaseChange?: ReleaseChange;
  /** A question the call's server asked mid-call, waiting for the owner. */
  elicitation?: PendingElicitation;
  /** Cameron's own question (`ask_owner`) this call is waiting on. */
  question?: PendingQuestion;
  /**
   * For a transaction edit: the validation result previewing exactly this plan, or null if there
   * is none. Unset for every other tool. See editPreview.ts.
   */
  preview?: Record<string, unknown> | null;
}

/** A consecutive run of tool calls, rendered as a single collapsible card. */
export interface ToolActivityGroup {
  kind: "tools";
  id: string;
  activities: ToolActivity[];
}

export interface PlainMessageItem {
  kind: "message";
  id: string;
  message: MessageResponse;
}

/** The replies after this came from another model than the ones before. */
export interface ModelChangeItem {
  kind: "modelChange";
  id: string;
  from: ModelMark;
  to: ModelMark;
}

export type ThreadItem = ToolActivityGroup | PlainMessageItem | ModelChangeItem;

/**
 * Fold a repeated message's fields into the one already kept. Only additive fields are copied —
 * a later chunk never blanks text the first one carried.
 */
function mergeInto(target: MessageResponse, extra: MessageResponse): void {
  const from = extra.data as unknown as Record<string, unknown> | undefined;
  const into = target.data as unknown as Record<string, unknown>;
  if (!from) return;
  if (Array.isArray(from.tool_calls) && from.tool_calls.length > 0) {
    into.tool_calls = from.tool_calls;
  }
  if (Array.isArray(from.pendingToolCallIds) && from.pendingToolCallIds.length > 0) {
    into.pendingToolCallIds = from.pendingToolCallIds;
    if (from.releaseChange) into.releaseChange = from.releaseChange;
  }
  if (Array.isArray(from.pendingElicitations) && from.pendingElicitations.length > 0) {
    into.pendingElicitations = from.pendingElicitations;
  }
  if (Array.isArray(from.pendingQuestions) && from.pendingQuestions.length > 0) {
    into.pendingQuestions = from.pendingQuestions;
  }
  if (from.model) into.model = from.model;
  if (typeof from.content === "string" && from.content.trim() !== "" && !into.content) {
    into.content = from.content;
  }
}

/**
 * AI text worth rendering, ignoring tool calls riding on the same message.
 *
 * Uses the SAME extraction the renderer uses. A replayed history stores content as an array whose
 * blocks include `tool_call` entries, so checking array LENGTH would count a calls-only message as
 * text — breaking the group and rendering an empty bubble.
 */
function hasVisibleText(message: MessageResponse): boolean {
  return getMessageContent(message).trim() !== "";
}

/**
 * Flattens a thread into render-ready items, grouping consecutive tool calls.
 *
 * Results are consumed out of the list by id, so a result never renders on its own — that
 * double-rendering is what the old two-component layout did.
 */
export function buildThreadItems(
  input: MessageResponse[],
  opts: { settled?: boolean } = {},
): ThreadItem[] {
  // Dedup by type+id: ids are unique only WITHIN a type (an AI message's synthetic id and a tool
  // message's call id are different namespaces), so keying on id alone can drop a real message.
  //
  // Repeats are MERGED rather than discarded. The server sends the pending-approval marker as its
  // own chunk bearing the id of the message that made the call; dropping it outright would throw
  // the approval gate away in any shape where that chunk stayed a separate message.
  const byKey = new Map<string, MessageResponse>();
  const messages: MessageResponse[] = [];
  for (const message of input) {
    const id = message.data?.id;
    if (!id) {
      messages.push(message);
      continue;
    }
    const key = `${message.type}:${id}`;
    const existing = byKey.get(key);
    if (!existing) {
      const copy = { ...message, data: { ...message.data } } as MessageResponse;
      byKey.set(key, copy);
      messages.push(copy);
      continue;
    }
    mergeInto(existing, message);
  }

  // Index every result by the call it answers, so a call can find its result wherever it landed.
  const resultsByCallId = new Map<string, MessageResponse>();
  const knownCallIds = new Set<string>();
  // Pending ids are collected across the WHOLE thread, not per message. Streaming merges the
  // pending chunk into the message that made the call, but a replayed history can carry it on a
  // separate one — reading it per message would silently lose the gate in that shape.
  // Only after the owner's last message, though: a new message replaces an approval still waiting.
  // The server records those on the message; the live screen works them out from the order.
  const pendingCallIds = new Set<string>();
  const replacedCallIds = new Set<string>();
  const lastHuman = messages.findLastIndex((m) => m.type === "human");
  let releaseChange: ReleaseChange | undefined;
  for (const [index, message] of messages.entries()) {
    if (isToolMessage(message)) resultsByCallId.set(message.data.tool_call_id, message);
    else if (message.type === "ai") {
      for (const call of getToolCalls(message)) knownCallIds.add(call.id);
      const waiting = index > lastHuman ? pendingCallIds : replacedCallIds;
      for (const id of getPendingToolCallIds(message)) waiting.add(id);
      if (index < lastHuman) {
        // Harmless once answered: a call with a result is never shown as replaced.
        for (const q of (message.data as AIMessageData).pendingQuestions ?? []) {
          if (q.toolCallId) replacedCallIds.add(q.toolCallId);
        }
      }
      releaseChange = (message.data as AIMessageData).releaseChange ?? releaseChange;
    } else if (message.type === "human") {
      for (const id of (message.data as BasicMessageData).replacedCallIds ?? []) {
        replacedCallIds.add(id);
      }
    }
  }

  const asking = new Map<string, PendingElicitation>();
  for (const e of pendingElicitationsIn(messages)) if (e.toolCallId) asking.set(e.toolCallId, e);
  const questions = new Map<string, PendingQuestion>();
  for (const q of pendingQuestionsIn(messages)) if (q.toolCallId) questions.set(q.toolCallId, q);

  const items: ThreadItem[] = [];
  let openGroup: ToolActivityGroup | null = null;
  let model: ModelMark | null = null;

  const pushActivity = (activity: ToolActivity, groupId: string) => {
    if (!openGroup) {
      openGroup = { kind: "tools", id: groupId, activities: [] };
      items.push(openGroup);
    }
    openGroup.activities.push(activity);
  };

  for (const [index, message] of messages.entries()) {
    if (isToolMessage(message)) {
      // Already rendered inside its call's card. An orphan (a result whose call never streamed)
      // still deserves a card rather than vanishing.
      const callId = message.data.tool_call_id;
      if (knownCallIds.has(callId)) continue;
      pushActivity(
        {
          callId,
          name: message.data.name,
          args: {},
          result: message,
          isPending: false,
          isUnfinished: false,
          isReplaced: false,
          isGated: requiresApproval(message.data.name),
        },
        `tools-${message.data.id || index}`,
      );
      continue;
    }

    if (message.type === "ai") {
      const toolCalls = getToolCalls(message);

      const mark = (message.data as AIMessageData).model;
      if (mark && isNewMark(model, mark)) {
        // A first reported name is news to Cameron, not a change.
        if (model && (!sameModel(model, mark) || model.reported)) {
          openGroup = null;
          items.push({
            kind: "modelChange",
            id: `model-${message.data?.id || index}`,
            from: model,
            to: mark,
          });
        }
        model = mark;
      }

      if (hasVisibleText(message)) {
        // Text ends any open run: the agent said something between the calls.
        openGroup = null;
        items.push({ kind: "message", id: `ai-${message.data?.id || index}`, message });
      } else if (toolCalls.length === 0) {
        // No text and no calls: nothing a reader can see.
        continue;
      }

      for (const call of toolCalls) {
        pushActivity(
          toActivity(
            call,
            resultsByCallId,
            pendingCallIds,
            replacedCallIds,
            asking,
            questions,
            opts.settled ?? false,
            releaseChange,
          ),
          `tools-${message.data?.id || index}`,
        );
      }
      continue;
    }

    openGroup = null;
    items.push({ kind: "message", id: `${message.type}-${message.data?.id || index}`, message });
  }

  // Thread-wide, in order: an edit's validation is usually in an earlier card than the edit.
  const activities = items.flatMap((i) => (i.kind === "tools" ? i.activities : []));
  linkPreviews(activities);
  linkDocumentReadings(activities);

  return items;
}

function toActivity(
  call: ToolCall,
  resultsByCallId: Map<string, MessageResponse>,
  pending: Set<string>,
  replaced: Set<string>,
  asking: Map<string, PendingElicitation>,
  questions: Map<string, PendingQuestion>,
  settled: boolean,
  releaseChange?: ReleaseChange,
): ToolActivity {
  const result = resultsByCallId.get(call.id) ?? null;
  // A result settles the question: a call that ran is no longer awaiting a decision.
  const elicitation = result === null ? asking.get(call.id) : undefined;
  const question = result === null ? questions.get(call.id) : undefined;
  const isPending = result === null && !elicitation && !question && pending.has(call.id);
  const isReplaced = result === null && !isPending && replaced.has(call.id);
  return {
    callId: call.id,
    name: call.name,
    args: call.args ?? {},
    result,
    isPending,
    isUnfinished:
      settled && result === null && !isPending && !isReplaced && !elicitation && !question,
    isReplaced,
    isGated: requiresApproval(call.name),
    ...(isPending && releaseChange ? { releaseChange } : {}),
    ...(elicitation ? { elicitation } : {}),
    ...(question ? { question } : {}),
  };
}

/**
 * Server questions still waiting, latest per interrupt. The marker is its own message and its call
 * can sit on an earlier run's message, so they are read across the turn; only markers after the
 * owner's last message count, because a new message moves the thread past an unanswered one.
 */
export function pendingElicitationsIn(messages: MessageResponse[]): PendingElicitation[] {
  const lastHuman = messages.findLastIndex((m) => m.type === "human");
  const latest = new Map<string, PendingElicitation>();
  for (const message of messages.slice(lastHuman + 1)) {
    if (message.type !== "ai") continue;
    for (const e of (message.data as AIMessageData).pendingElicitations ?? []) {
      latest.delete(e.interruptId);
      latest.set(e.interruptId, e);
    }
  }
  return [...latest.values()];
}

/** Cameron's own questions still waiting, read like `pendingElicitationsIn`. */
export function pendingQuestionsIn(messages: MessageResponse[]): PendingQuestion[] {
  const lastHuman = messages.findLastIndex((m) => m.type === "human");
  const latest = new Map<string, PendingQuestion>();
  for (const message of messages.slice(lastHuman + 1)) {
    if (message.type !== "ai") continue;
    for (const q of (message.data as AIMessageData).pendingQuestions ?? []) {
      latest.delete(q.interruptId);
      latest.set(q.interruptId, q);
    }
  }
  return [...latest.values()];
}

/** Ids of the gated calls awaiting a human decision, in thread order. */
export function pendingApprovalIds(messages: MessageResponse[]): string[] {
  return pendingApprovalCalls(messages).map((c) => c.callId);
}

/** The gated calls awaiting a human decision, with the tool each one names. */
export function pendingApprovalCalls(
  messages: MessageResponse[],
): { callId: string; name: string }[] {
  return buildThreadItems(messages)
    .flatMap((i) => (i.kind === "tools" ? i.activities : []))
    .filter((a) => a.isPending && a.isGated)
    .map((a) => ({ callId: a.callId, name: a.name }));
}

/** The owner's message whose answer ends at each item, by the item's id. */
export function turnEnds(items: ThreadItem[]): Map<string, string> {
  const ends = new Map<string, string>();
  let turn: string | null = null;
  items.forEach((item, i) => {
    if (item.kind === "message" && item.message.type === "human") {
      turn = item.message.data.id;
      return;
    }
    const next = items[i + 1];
    const last = !next || (next.kind === "message" && next.message.type === "human");
    if (turn && last) ends.set(item.id, turn);
  });
  return ends;
}
