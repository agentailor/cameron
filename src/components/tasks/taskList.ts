import { isGatedTool, requiresApproval } from "@/lib/agent/gatedTools";
import type { TaskView } from "@/types/task";

/** Pure: how /tasks groups, filters and words the tasks. See docs/UI.md. */

export type TaskFilter = "all" | "on" | "off";

/** "weekly-digest" → "Weekly digest". */
export function taskTitle(name: string): string {
  const words = name.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The owner's own tasks, and the shipped ones they turned on, ahead of the recommended rest. */
export function splitTasks(tasks: TaskView[]): { yours: TaskView[]; recommended: TaskView[] } {
  const yours: TaskView[] = [];
  const recommended: TaskView[] = [];
  for (const t of tasks) (t.origin === "own" || t.joined ? yours : recommended).push(t);
  return { yours, recommended };
}

const keeps = (filter: TaskFilter, t: TaskView) =>
  filter === "all" || (filter === "on" ? t.enabled : !t.enabled);

export function filterTasks(tasks: TaskView[], filter: TaskFilter): TaskView[] {
  return tasks.filter((t) => keeps(filter, t));
}

export function filterCounts(tasks: TaskView[]): Record<TaskFilter, number> {
  return {
    all: tasks.length,
    on: filterTasks(tasks, "on").length,
    off: filterTasks(tasks, "off").length,
  };
}

const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
const DAY_NAMES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

const ordinal = (n: number) => {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th");
  return `${n}${suffix}`;
};

const number = (s: string) => (/^\d{1,2}$/.test(s) ? Number(s) : null);

/** A weekday field (`MON`, `1`, `1,5`, `MON-FRI`) as day indexes, or null when it's anything else. */
function weekdays(field: string): number[] | null {
  const one = (part: string) => {
    const named = DAY_NAMES.indexOf(part.toUpperCase());
    const n = named >= 0 ? named : number(part);
    return n !== null && n >= 0 && n <= 7 ? n % 7 : null;
  };
  const days: number[] = [];
  for (const part of field.split(",")) {
    const [from, to, ...extra] = part.split("-");
    const a = one(from);
    const b = to === undefined ? a : one(to);
    if (a === null || b === null || extra.length > 0 || b < a) return null;
    for (let d = a; d <= b; d++) days.push(d);
  }
  return [...new Set(days)].sort((x, y) => x - y);
}

/** A five-field cron in plain words for the common shapes; anything else is shown as written. */
export function scheduleInWords(cron: string): string {
  const parts = cron.trim().split(/\s+/);
  if (parts.length !== 5) return cron;
  const [min, hour, dom, month, dow] = parts;
  const m = number(min);
  const h = number(hour);
  if (m === null || h === null || m > 59 || h > 23 || month !== "*") return cron;
  const at = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  if (dom === "*" && dow === "*") return `every day at ${at}`;
  if (dom === "*") {
    const days = weekdays(dow);
    if (!days) return cron;
    if (days.join() === "1,2,3,4,5") return `weekdays at ${at}`;
    const names = days.map((d) => DAYS[d]);
    const list =
      names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
    return `${list} at ${at}`;
  }
  const day = number(dom);
  if (dow === "*" && day !== null && day >= 1 && day <= 31)
    return `the ${ordinal(day)} of the month at ${at}`;
  return cron;
}

/**
 * What a task may do without asking, from the tools it declares and the ones granted. Honest
 * about its limit: a run that calls a write it never declared still pauses for approval.
 */
export function mayDoLine(task: Pick<TaskView, "suggestedGrants" | "grantedTools">): string {
  const granted = new Set(task.grantedTools);
  const pausing = [...new Set([...task.suggestedGrants, ...task.grantedTools])].filter(
    requiresApproval,
  );
  if (pausing.length === 0) return "never writes without asking";
  const free = pausing.filter((t) => granted.has(t)).length;
  const noun = pausing.every(isGatedTool) ? "write" : "action";
  if (free === pausing.length) return `${noun}s without asking`;
  return free === 0 ? `asks before each ${noun}` : `asks before some ${noun}s`;
}

/** The row's meta line: schedule in words · next run (or off) · what it may do unasked. */
export function metaLine(task: TaskView, next: string | null): string {
  const when = task.enabled && next ? `next ${next}` : "off, only Run now";
  return [scheduleInWords(task.schedule), when, mayDoLine(task)].join(" · ");
}
