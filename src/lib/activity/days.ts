/** Pure: day groups for the Activity page, read in the owner's zone, not the browser's. */

const dayKey = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);

/** The calendar day before a `YYYY-MM-DD`, by date arithmetic (a clock change can't skew it). */
const previousDay = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
};

/** "Today · Fri 4 Dec", "Yesterday · Thu 3 Dec", "Tue 1 Dec" (the year when it isn't this one). */
export function dayLabel(at: Date, now: Date, timeZone: string): string {
  const base = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(dayKey(at, timeZone).slice(0, 4) === dayKey(now, timeZone).slice(0, 4)
      ? {}
      : { year: "numeric" as const }),
  })
    .format(at)
    .replace(",", "");
  const key = dayKey(at, timeZone);
  const today = dayKey(now, timeZone);
  if (key === today) return `Today · ${base}`;
  if (key === previousDay(today)) return `Yesterday · ${base}`;
  return base;
}

/** "09:41" in the zone. */
export function timeLabel(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);
}

export interface DayGroup<T> {
  /** `YYYY-MM-DD` in the zone. */
  key: string;
  label: string;
  items: T[];
}

/** Consecutive items on the same day share a group; the input is already newest first. */
export function groupByDay<T extends { at: string }>(
  items: T[],
  now: Date,
  timeZone: string,
): DayGroup<T>[] {
  const groups: DayGroup<T>[] = [];
  for (const item of items) {
    const at = new Date(item.at);
    const key = dayKey(at, timeZone);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(item);
    else groups.push({ key, label: dayLabel(at, now, timeZone), items: [item] });
  }
  return groups;
}
