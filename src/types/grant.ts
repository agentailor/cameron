/**
 * A tool grant's scope: whose runs it applies to. `task` (id = task name) or `channel` (id = the
 * channel, v9: `email`); another kind is a new member here and a new caller of the repository.
 */
export type GrantScope = { kind: "task" | "channel"; id: string };

/** A granted tool, and the MCP server it belongs to (null for Cameron's own tools). */
export interface ToolGrant {
  tool: string;
  serverId: string | null;
}
