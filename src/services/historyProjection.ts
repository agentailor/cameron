import type { BaseMessage } from "@langchain/core/messages";
import type { ReleaseChange } from "@/lib/agent/release";
import { stripCurrentDate } from "@/lib/agent/messageContext";
import { replacedCallsOf, replacedQuestionsOf } from "@/lib/agent/replacedCalls";
import { modelMarkOf } from "@/lib/agent/modelMark";
import type {
  AIMessageData,
  BasicMessageData,
  MessageResponse,
  ToolCall,
  ToolMessageData,
} from "@/types/message";

// `toDict()` is LangChain's serialization, not our wire contract — casting it shipped every
// field it carries. Projecting explicitly keeps `MessageResponse` the actual shape.

/** Keep a key only when it carries information. */
function put<T extends object>(target: T, key: keyof T, value: unknown): void {
  if (value === undefined || value === null) return;
  if (Array.isArray(value) && value.length === 0) return;
  if (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0) return;
  (target as Record<string, unknown>)[key as string] = value;
}

type ContentBlock = { type?: string; id?: string };

/** True when `content` only restates `tool_calls`. Mixed content keeps its prose. */
function isRedundantToolCallContent(content: unknown, toolCalls: ToolCall[] | undefined): boolean {
  if (!Array.isArray(content) || content.length === 0) return false;
  if (!toolCalls || toolCalls.length === 0) return false;
  const ids = new Set(toolCalls.map((call) => call.id));
  return (content as ContentBlock[]).every(
    (block) => block?.type === "tool_call" && !!block.id && ids.has(block.id),
  );
}

/** `toDict()` output — `data` carries provider fields beyond LangChain's declared type. */
type CheckpointMessage = {
  type?: string;
  data?: Record<string, unknown>;
};

function projectMessage(raw: CheckpointMessage): MessageResponse {
  const type = raw.type;
  const d = raw.data ?? {};

  if (type === "ai") {
    const data = {} as AIMessageData;
    const toolCalls = d.tool_calls as ToolCall[] | undefined;
    put(data, "id", d.id);
    if (!isRedundantToolCallContent(d.content, toolCalls)) put(data, "content", d.content);
    put(data, "tool_calls", toolCalls);
    put(data, "pendingToolCallIds", d.pendingToolCallIds);
    put(data, "model", modelMarkOf(d.additional_kwargs));
    return { type: "ai", data };
  }

  if (type === "tool") {
    const data = {} as ToolMessageData;
    put(data, "id", d.id);
    put(data, "content", d.content);
    put(data, "tool_call_id", d.tool_call_id);
    put(data, "name", d.name);
    put(data, "status", d.status);
    // A chart renders from its artifact, not from content — dropping it blanks the chart.
    put(data, "artifact", d.artifact);
    return { type: "tool", data };
  }

  // Human: attachments ride inside the content array, so it passes through untouched. The
  // date line the agent was given (messageContext.ts) is not the owner's text.
  const data = {} as BasicMessageData;
  put(data, "id", d.id);
  put(data, "content", type === "error" ? d.content : withoutDate(d.content));
  put(data, "attachments", d.attachments);
  put(data, "replacedCallIds", [
    ...replacedCallsOf(d.additional_kwargs),
    ...replacedQuestionsOf(d.additional_kwargs),
  ]);
  return { type: type === "error" ? "error" : "human", data };
}

function withoutDate(content: unknown): unknown {
  if (typeof content === "string") return stripCurrentDate(content);
  if (!Array.isArray(content)) return content;
  return content.map((block, i) =>
    i === 0 && (block as { type?: string })?.type === "text"
      ? { ...block, text: stripCurrentDate((block as { text: string }).text) }
      : block,
  );
}

/** Project a checkpoint's messages onto the fields the UI reads. */
export function projectHistory(messages: BaseMessage[]): MessageResponse[] {
  return messages.map((msg) => projectMessage(msg.toDict() as unknown as CheckpointMessage));
}

/** Exported for tests, which feed plain `toDict()` output. */
export const __projectMessage = projectMessage;

/**
 * Mark the calls a reloaded thread is paused on, as the live stream does. History holds only
 * messages; without this, a paused thread opened later shows no approval card.
 */
export function markPendingCalls(
  messages: MessageResponse[],
  pendingCallIds: string[],
  releaseChange: ReleaseChange | null = null,
): MessageResponse[] {
  if (pendingCallIds.length === 0) return messages;
  const pending = new Set(pendingCallIds);
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.type !== "ai") continue;
    const data = m.data as AIMessageData;
    const ids = (data.tool_calls ?? []).map((c) => c.id).filter((id) => id && pending.has(id));
    if (ids.length === 0) return messages;
    const copy = [...messages];
    copy[i] = {
      ...m,
      data: {
        ...data,
        pendingToolCallIds: ids as string[],
        ...(releaseChange ? { releaseChange } : {}),
      },
    };
    return copy;
  }
  return messages;
}
