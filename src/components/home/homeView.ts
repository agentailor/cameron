import type { HomeResponse, WriteCounts } from "@/types/home";
import { MISSING_ACCESS, describeAll, type MissingAccess } from "@/lib/tasks/missingAccess";

/** Pure: what Home says about runs and when it shows at all. See docs/UI.md. */

export type NeedsYouTag = "APPROVE" | "ANSWER" | "CONNECT" | "REVIEW";

/**
 * A paused run's tag: an approval, a connected server's question (an answer, never an approval),
 * or a server it can't use until the owner connects or turns it on.
 */
export function needsYouTag(pauseReason: string | null): NeedsYouTag {
  if (pauseReason === "server_request") return "ANSWER";
  if (pauseReason === "approval") return "APPROVE";
  if (pauseReason === MISSING_ACCESS) return "CONNECT";
  return "REVIEW";
}

export function pauseLine(
  pauseReason: string | null,
  missingAccess: readonly MissingAccess[] | null = null,
): string {
  const tag = needsYouTag(pauseReason);
  if (tag === "ANSWER") return "a connected server is asking you something";
  if (tag === "APPROVE") return "an action needs your approval";
  if (tag === "CONNECT") {
    return missingAccess?.length ? describeAll(missingAccess) : "a server it needs can't be used";
  }
  return "waiting for you";
}

/** "wrote nothing", "3 written · 2 without asking", "1 written · 1 failed". */
export function writesLine({ written, granted, failed }: WriteCounts): string {
  const parts = [
    written > 0 ? `${written} written` : "wrote nothing",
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
