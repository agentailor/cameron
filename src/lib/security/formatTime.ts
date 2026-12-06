/** Times on the Security page, in the owner's zone. Pure; `now` is passed in so a render is stable. */

/** "Thu 3 Dec 21:14" */
export function formatWhen(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("weekday")} ${get("day")} ${get("month")} ${get("hour")}:${get("minute")}`;
}

/** "active now", "active 2 h ago", "active 3 d ago" */
export function activeAgo(lastSeenIso: string, nowIso: string): string {
  const minutes = Math.max(0, Math.floor((Date.parse(nowIso) - Date.parse(lastSeenIso)) / 60_000));
  if (minutes < 10) return "active now";
  if (minutes < 60) return `active ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `active ${hours} h ago`;
  return `active ${Math.floor(hours / 24)} d ago`;
}
