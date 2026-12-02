import { calendarDay } from "@/lib/time/calendarDay";

/**
 * The context a message from the owner carries: today's date, as a prefix on the message itself,
 * not in the system prompt. The prompt then never changes from day to day, and neither does any
 * earlier turn, so a provider's prompt cache keeps the whole prefix of the conversation. The
 * agent is rebuilt per message, so the date is never stale. Shared by the chat, email runs and
 * the eval runner, so they can't drift. A task run's framing names its own day instead.
 */

export interface OwnerDay {
  at: Date;
  timezone: string;
  /** False when the owner hasn't set a zone and the server's is used. */
  isSet: boolean;
}

export function currentDatePrefix(day: OwnerDay): string {
  const { iso, weekday } = calendarDay(day.at, day.timezone);
  const zone = day.isSet
    ? day.timezone
    : `the server's time zone ${day.timezone}; the owner hasn't set theirs`;
  return `[Current date: ${iso} (${weekday}), ${zone}]`;
}

/** The owner's text as the agent reads it: the date line, a blank line, then the text. */
export function withCurrentDate(text: string, day: OwnerDay): string {
  return `${currentDatePrefix(day)}\n\n${text}`;
}

const PREFIX = /^\[Current date: [^\]\n]*\]\n\n/;

/** The owner's text as they wrote it, for the UI. Text without the prefix is returned as is. */
export function stripCurrentDate(text: string): string {
  return text.replace(PREFIX, "");
}
