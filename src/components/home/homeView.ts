import { connectedCalls } from "@/lib/tasks/writes";
import type { HomeResponse, WriteCounts } from "@/types/home";

/** Pure: what Home says about runs and when it shows at all. See docs/UI.md. */

/** A paused run's tag: an approval, or a question from Cameron or a server (never an approval). */
export function needsYouTag(pauseReason: string | null): "APPROVE" | "ANSWER" | "REVIEW" {
  if (pauseReason === "server_request" || pauseReason === "question") return "ANSWER";
  if (pauseReason === "approval") return "APPROVE";
  return "REVIEW";
}

export function pauseLine(pauseReason: string | null): string {
  const tag = needsYouTag(pauseReason);
  if (pauseReason === "question") return "Cameron has a question for you";
  if (tag === "ANSWER") return "a connected server is asking you something";
  if (tag === "APPROVE") return "an action needs your approval";
  return "waiting for you";
}

/** "wrote nothing", "3 written · 2 without asking", "wrote nothing · 3 connected tool calls". */
export function writesLine({ written, connected, granted, failed }: WriteCounts): string {
  const parts = [
    written > 0 ? `${written} written` : "wrote nothing",
    ...(connected > 0 ? [connectedCalls(connected)] : []),
    ...(granted > 0 ? [`${granted} without asking`] : []),
    ...(failed > 0 ? [`${failed} failed`] : []),
  ];
  return parts.join(" · ");
}

/**
 * Home leads with tasks only once there is something about them: a paused run, any run, or a task
 * turned on. Otherwise it is the chat hero a new owner has always seen.
 */
export function showsTasks(home: HomeResponse | undefined): boolean {
  if (!home) return false;
  return home.needsYou.length > 0 || home.recent.length > 0 || home.comingUp.length > 0;
}

/** One line of plain text from a markdown report, for a row. */
export function plainSummary(markdown: string, max = 220): string {
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+\.|>)\s+/gm, "")
    .replace(/(\*\*|__|`|~~)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
