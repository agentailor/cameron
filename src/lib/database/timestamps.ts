/**
 * The `mode: "string"` timestamp columns hand back a naive literal ("2026-09-05 10:20:18.013")
 * that is ALREADY UTC; `new Date(...)` would read it as local and shift it by the offset. These
 * helpers pin the interpretation to UTC in both directions. Getting it wrong is silent: every value
 * still parses, it is just off by the server's UTC offset.
 */

export function columnTimestampToIso(value: string): string {
  const iso = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? value : date.toISOString();
}

/** A timestamp column's value as a `Date`, read as UTC. */
export function columnToDate(value: string): Date {
  return new Date(columnTimestampToIso(value));
}

/** ISO string -> the literal format the timestamp columns compare against (UTC, no zone suffix). */
export function toColumnTimestamp(iso: string): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().replace("T", " ").replace("Z", "");
}

/**
 * The UTC midnight that ends a date-only value ("2026-10-30"), as a column literal, for an
 * exclusive upper bound. Null when the value carries a time or isn't a real day.
 */
export function endOfDateOnly(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const day = new Date(`${value}T00:00:00.000Z`);
  // Some engines roll "2026-02-31" over to March instead of rejecting it.
  if (Number.isNaN(day.getTime()) || !day.toISOString().startsWith(value)) return null;
  day.setUTCDate(day.getUTCDate() + 1);
  return toColumnTimestamp(day.toISOString());
}
