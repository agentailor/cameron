import type { TaskRunView } from "@/types/task";

/** How a run's origin reads on screen. Pure: the run page, Home and /tasks share it. */
type RunOrigin = Pick<TaskRunView, "source" | "trigger">;

/** The run's name in a list: its task, or "email message" for a message on the email channel. */
export function runTitle(run: RunOrigin & { taskName: string }): string {
  return run.source === "channel" ? `${run.taskName} message` : run.taskName;
}

/** The short trigger word: "Run now", "email", "schedule". */
export function triggerLabel(run: RunOrigin): string {
  if (run.trigger === "manual") return "Run now";
  if (run.trigger === "message") return "email";
  return "schedule";
}

/** The run's kind in a sentence: "Run now", "email message", "scheduled run". */
export function runKindLabel(run: RunOrigin): string {
  if (run.trigger === "manual") return "Run now";
  if (run.trigger === "message") return "email message";
  return "scheduled run";
}

/** What `slot` means for this run. */
export function slotLabel(run: RunOrigin): string {
  if (run.trigger === "manual") return "Asked";
  if (run.trigger === "message") return "Received";
  return "Scheduled";
}

/** Where its grants are set. */
export function grantsHref(run: RunOrigin): string {
  return run.source === "channel" ? "/settings/email" : "/tasks";
}
