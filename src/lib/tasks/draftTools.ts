import { nextSlot } from "@agentailor/agent-tasks";
import { prefixedToolName } from "@agentailor/mcp-disclosure";
import { GATED_TOOL_NAMES, UNGATED_TOOL_NAMES, requiresApproval } from "@/lib/agent/gatedTools";
import { calendarDay } from "@/lib/time/calendarDay";
import { isGrantableIn } from "./grants";

/**
 * What a drafted task's tools and schedule amount to, for `validate_task`: pure, so it tests
 * without a database (the caller loads the servers). Reads the saved catalog and sign-in state;
 * connects to nothing. Whether a server is signed in is checked here, at creation only: a sign-in
 * that expires later makes the run ask for a new one. See docs/TASKS.md.
 */

/** A connected server as the checks need it. */
export interface DraftServer {
  name: string;
  enabled: boolean;
  signedIn: boolean;
  /** Its tools' prefixed names (`server_tool`); empty when no catalog was read yet. */
  tools: string[];
}

export interface DraftTool {
  name: string;
  /** `built-in`, or the server it belongs to. */
  source: string;
  /** Whether a call pauses in a run that hasn't been granted it. */
  pauses: boolean;
}

export interface ToolProblem {
  field: "tools";
  message: string;
  /** What is wrong, structured, for a page that words it itself. */
  tool: string;
  reason: "unknown" | "off" | "signed_out";
  server?: string;
}

const BUILT_IN = new Set<string>([...GATED_TOOL_NAMES, ...UNGATED_TOOL_NAMES]);

export function checkDraftTools(
  names: readonly string[],
  servers: readonly DraftServer[],
): { tools: DraftTool[]; problems: ToolProblem[]; suggestedGrants: string[] } {
  const tools: DraftTool[] = [];
  const problems: ToolProblem[] = [];
  for (const name of names) {
    if (BUILT_IN.has(name)) {
      tools.push({ name, source: "built-in", pauses: requiresApproval(name) });
      continue;
    }
    // A server whose prefix the name carries: listed, or (no catalog yet) likely its tool.
    const server = servers.find(
      (s) => s.tools.includes(name) || (s.tools.length === 0 && name.startsWith(`${s.name}_`)),
    );
    if (!server) {
      problems.push({
        field: "tools",
        message: `"${name}" isn't a tool Cameron or a connected server has. Use the exact name load_tools gives.`,
        tool: name,
        reason: "unknown",
      });
      continue;
    }
    tools.push({ name, source: server.name, pauses: true });
    if (!server.enabled) {
      problems.push({
        field: "tools",
        message: `"${name}" is on ${server.name}, which is turned off. The owner can turn it on in Connections.`,
        tool: name,
        reason: "off",
        server: server.name,
      });
    } else if (!server.signedIn) {
      problems.push({
        field: "tools",
        message: `"${name}" needs ${server.name} signed in, and it isn't. The owner can sign in on Connections.`,
        tool: name,
        reason: "signed_out",
        server: server.name,
      });
    }
  }
  const suggestedGrants = tools
    .filter((t) => t.pauses && isGrantableIn("task", t.name))
    .map((t) => t.name);
  return { tools, problems, suggestedGrants };
}

/** What a task still needs, in the owner's words, one line per cause. */
export function needsOf(problems: readonly ToolProblem[]): string[] {
  const lines = problems.map((p) =>
    p.reason === "off"
      ? `${p.server} turned on`
      : p.reason === "signed_out"
        ? `${p.server} signed in`
        : `a connected server with ${p.tool}`,
  );
  return [...new Set(lines)];
}

/** A server's tools as prefixed names, from its catalog. */
export function catalogToolNames(serverName: string, tools: readonly { name: string }[]): string[] {
  return tools.map((t) => prefixedToolName(serverName, t.name));
}

/** The eval harness's mock servers as the checks need them: all enabled, none stored. */
export function draftServersOf(
  servers: readonly {
    name: string;
    authRequired: boolean;
    catalog: { tools: { name: string }[] } | null;
  }[],
): DraftServer[] {
  return servers.map((s) => ({
    name: s.name,
    enabled: true,
    signedIn: !s.authRequired,
    tools: catalogToolNames(s.name, s.catalog?.tools ?? []),
  }));
}

/** The next `count` runs of a schedule, in plain words in its zone. */
export function nextRuns(schedule: string, timezone: string, now: Date, count = 3): string[] {
  const runs: string[] = [];
  let from = now;
  for (let i = 0; i < count; i++) {
    const at = nextSlot(schedule, { now: from, timezone });
    const time = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(at);
    runs.push(`${calendarDay(at, timezone).long}, ${time}`);
    from = at;
  }
  return runs;
}
