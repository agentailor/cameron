/** Messages from the owner a chat is meant for. Shown on the message box; nothing stops at it yet. */
export const CHAT_MESSAGE_LIMIT = 100;

export type GaugeLevel = "low" | "medium" | "high";

/** How full a chat is, for the gauge's color. */
export function gaugeLevel(sent: number, limit = CHAT_MESSAGE_LIMIT): GaugeLevel {
  const share = sent / limit;
  if (share >= 0.8) return "high";
  return share >= 0.5 ? "medium" : "low";
}
