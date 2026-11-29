/**
 * A task run paused because a connected server it needs can't be used. Zero imports, because Home
 * and the run page render it. See docs/TASKS.md.
 */

/** The run's `pause_reason`, and the `type` of the interrupt a call raises mid-run. */
export const MISSING_ACCESS = "missing_access";

/** `missing`: no such server; `off`: turned off; `sign_in`: needs (re)authorization. */
export type AccessProblem = "missing" | "off" | "sign_in";

export interface MissingAccess {
  /** The server's name; null when only a tool name is known (no server provides it). */
  server: string | null;
  serverId: string | null;
  problem: AccessProblem;
  /** The tool that needed it, when that is all that is known. */
  tool?: string;
}

/** "mail needs sign-in", "notes is turned off", "no connected server has `x_y`". */
export function describeAccess(m: MissingAccess): string {
  if (!m.server) return `no connected server has \`${m.tool ?? "?"}\``;
  if (m.problem === "sign_in") return `${m.server} needs sign-in`;
  if (m.problem === "off") return `${m.server} is turned off`;
  return `${m.server} isn't connected`;
}

/** What the owner does about it, on the Connections page: "connect it", "turn it on". */
export function accessFix(m: MissingAccess): string {
  if (!m.server) return "add the server that provides it";
  if (m.problem === "sign_in") return "connect it";
  if (m.problem === "off") return "turn it on";
  return "add it back";
}

/** One line for a list of them: "mail needs sign-in; notes is turned off". */
export function describeAll(list: readonly MissingAccess[]): string {
  return list.map(describeAccess).join("; ");
}
