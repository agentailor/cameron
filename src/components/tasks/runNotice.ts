import type { TaskRunView } from "@/types/task";

export interface RunNotice {
  text: string;
  /** Still going: the page polls until it isn't. */
  pending: boolean;
  /** Where to look at the run, once it has a thread. */
  link: { href: string; label: string } | null;
}

/** What Run now says beside the button, following the run it started until it settles. */
export function runNotice(run: TaskRunView): RunNotice {
  const to = (label: string) => (run.threadId ? { href: `/thread/${run.threadId}`, label } : null);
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
