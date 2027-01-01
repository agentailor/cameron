import type { AIMessageData, MessageResponse } from "@/types/message";

/**
 * Messages a chat is meant for, tool results included: the owner's own say little about its
 * length. Shown on the message box; nothing stops at it yet.
 */
export const CHAT_MESSAGE_LIMIT = 300;

/** The conversation's messages: the owner's, Cameron's and tool results. */
export function countMessages(messages: readonly MessageResponse[]): number {
  return messages.filter((m) => {
    if (m.type === "error") return false;
    // The marker of a waiting question is the screen's, not a message.
    const data = m.data as AIMessageData;
    return !data.pendingElicitations && !data.pendingQuestions;
  }).length;
}

export type GaugeLevel = "low" | "medium" | "high";

/** How full a chat is, for the gauge's color. */
export function gaugeLevel(count: number, limit = CHAT_MESSAGE_LIMIT): GaugeLevel {
  const share = count / limit;
  if (share >= 0.8) return "high";
  return share >= 0.5 ? "medium" : "low";
}
