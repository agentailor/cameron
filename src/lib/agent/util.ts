import type { ContextClearing } from "./contextEditing";
import type { ModelSettings } from "./modelSettings";
import type { AskOwnerSurface } from "./prompt";
import type { WriteOrigin } from "@/types/writeRecord";
import type { DisclosureServer, ResolveMcpTool } from "@agentailor/mcp-disclosure";

export interface AgentConfigOptions {
  model?: string;
  provider?: string; // 'google' | 'openai' etc.
  /** Endpoint for the `openai-compatible` provider; the others resolve their own. */
  baseUrl?: string | null;
  /** The model this thread runs on (`readThreadModelSettings`); unset reads the default. */
  modelSettings?: ModelSettings;
  systemPrompt?: string; // system prompt override
  tools?: unknown[]; // tools from registry or direct tool objects
  /**
   * Omit the human-in-the-loop middleware so mutating tools run unattended.
   *
   * FOR THE EVAL HARNESS ONLY, which calls the agent factory directly and has no human to answer
   * an interrupt. It is deliberately NOT reachable from an HTTP request: nothing in the route,
   * the wire protocol, or the UI can set it, because the approval gate is Cameron's first rule.
   * An approval-gate eval case must leave this unset — that is the behavior it grades.
   */
  bypassApprovalForEval?: boolean;
  /**
   * Tools that run without pausing in this agent: the grants of the scheduled task it runs for
   * (docs/TASKS.md). Built-in writes pause anyway. Never set from a request's own input.
   */
  preApprovedTools?: readonly string[];
  /**
   * Record this agent's writes (docs/TASKS.md): who started them, and the run and thread they
   * belong to. Never from a request's input; unset in the eval harness.
   */
  recordWrites?: { origin: WriteOrigin; runId?: string | null; threadId?: string | null };
  /**
   * Calls the owner approved in this resume: recorded as approved even when their tool was
   * just granted ("always allow"), and run again if the owner had undone them. Checked against the pause first; never from a request as is.
   */
  approvedCallIds?: readonly string[];
  /**
   * Offer `ask_owner`, and where the agent runs, which picks how the system prompt says to use it.
   * The app sets `"task"` only, for now (docs/TASKS.md). Never from a request's input.
   */
  askOwner?: AskOwnerSurface;
  /**
   * Offer the task tools (`list_tasks`, `load_task`, `validate_task`, `create_task`, `update_task`): the chat
   * only, where the owner is present. A task or email run never creates tasks.
   */
  ownerTasks?: boolean;
  /**
   * In-process mock MCP servers, used instead of the stored ones. FOR THE EVAL HARNESS ONLY: those
   * cases test whether the model finds and uses capabilities, not MCP plumbing.
   */
  mcpForEval?: { servers: DisclosureServer[]; resolveTool: ResolveMcpTool };
  /**
   * Clear old tool results from long requests, which the app never does (docs/MEMORY.md). FOR THE
   * EVAL HARNESS ONLY, to replay what clearing does to an answer and to compare its wording.
   */
  contextClearingForEval?: ContextClearing & { readDocument?: (description: string) => string };
}
