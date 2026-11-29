import type { TaskRunView } from "@/types/task";
import { MISSING_ACCESS } from "@/lib/tasks/missingAccess";

/** A run's own page: its record, and where a paused run is resumed. */
export const runHref = (runId: string) => `/tasks/runs/${encodeURIComponent(runId)}`;

export interface RunNotice {
  text: string;
  /** Still going: the page polls until it isn't. */
  pending: boolean;
  /** Where to look at the run: its run page. */
  link: { href: string; label: string } | null;
}

/** What Run now says beside the button, following the run it started until it settles. */
export function runNotice(run: TaskRunView): RunNotice {
  const to = (label: string) => ({ href: runHref(run.id), label });
  switch (run.status) {
    case "running":
      return {
        text: "Run started.",
        pending: true,
        link: to("Watch it"),
      };
    case "paused":
      return {
        text:
          run.pauseReason === "server_request"
            ? "Run paused: a connected server is asking for your permission."
            : run.pauseReason === MISSING_ACCESS
              ? "Run paused: a server it needs can't be used."
              : "Run paused: an action needs your approval.",
        pending: false,
        link: to("Review"),
      };
    case "done":
      return {
        text: "Run finished.",
        pending: false,
        link: to("Open"),
      };
    case "failed":
      return {
        text: run.error ? `Run failed: ${run.error}` : "Run failed.",
        pending: false,
        link: to("Open"),
      };
  }
}
