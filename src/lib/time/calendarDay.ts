/**
 * A moment as a day in a time zone: what the agent is told "today" is. Pure, no imports.
 */
export interface CalendarDay {
  /** `2026-12-01` */
  iso: string;
  /** `Tuesday` */
  weekday: string;
  /** `Tuesday 1 December 2026` */
  long: string;
}

export function calendarDay(at: Date, timeZone: string): CalendarDay {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const numeric = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return {
    iso: `${numeric.year}-${numeric.month}-${numeric.day}`,
    weekday: parts.weekday,
    long: `${parts.weekday} ${parts.day} ${parts.month} ${parts.year}`,
  };
}

/** How the zone is named to the agent: the owner's, or the server's when they set none. */
export function zoneLabel(zone: { timezone: string; isSet: boolean }): string {
  return zone.isSet ? zone.timezone : "the server's time zone; the owner hasn't set theirs";
}
