/**
 * A tool grant's scope: what it applies to. `task` (id = task name), `channel` (id = the channel,
 * v9: `email`) or `chat` (id = `chat`: every conversation with the owner in it); another kind is
 * a new member here and a new caller of the repository.
 */
export type GrantScope = { kind: "task" | "channel" | "chat"; id: string };

/** A granted tool, and the MCP server it belongs to (null for Cameron's own tools). */
export interface ToolGrant {
  tool: string;
  serverId: string | null;
}
