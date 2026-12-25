/**
 * Which tool calls pause for a human decision. The rule is {@link requiresApproval}; the server's
 * gate (`approvalGate.ts`), the resume mapping and the chat UI all use it, so they cannot disagree.
 *
 * This lives in its own module — with NO imports — because client components need it to
 * style the approval gate. `capabilities.ts` pulls in the tool modules, which reach the
 * repositories and `pg`; importing it from the browser drags Postgres into the bundle.
 */

/**
 * The built-in tools that write to financial records, or shape such writes. Not every write:
 * `remember` and `forget` only change what Cameron knows, and announce themselves instead
 * (docs/MEMORY.md).
 */
export const GATED_TOOL_NAMES = [
  "log_expense",
  "import_transactions_csv",
  "create_category",
  "set_config",
  "update_transaction",
  "delete_transaction",
  "log_from_document",
  // A schedule is a standing commitment, and never grantable (below).
  "create_task",
  "update_task",
] as const;

/**
 * Writes that are NOT gated: they change what Cameron knows, not the records, and the chat shows
 * each one as it happens (docs/MEMORY.md). Never also in GATED_TOOL_NAMES.
 */
export const ANNOUNCED_TOOL_NAMES = ["remember", "forget"] as const;

/** Must equal `LOAD_TOOLS_TOOL` in `@agentailor/mcp-disclosure` (pinned by a test). */
export const LOAD_TOOLS_TOOL_NAME = "load_tools";

/**
 * Every tool that runs without approval: built-in reads, the announced memory writes, and
 * `load_tools`. An allowlist, so any other name — every MCP tool, whenever it was loaded — is
 * gated. capabilities.test.ts pins it to the registered tools.
 */
export const UNGATED_TOOL_NAMES = [
  "query_transactions",
  "describe_finance_schema",
  "run_sql",
  "list_categories",
  "get_config",
  "inspect_csv",
  "read_csv_rows",
  "validate_csv_import",
  "validate_transaction_update",
  "validate_transaction_delete",
  "read_document",
  "load_skill",
  "render_chart",
  "recall",
  // Asking changes nothing; an answer is not an approval.
  "ask_owner",
  // Reading tasks and checking a draft change nothing.
  "list_tasks",
  "load_task",
  "validate_task",
  ...ANNOUNCED_TOOL_NAMES,
  LOAD_TOOLS_TOOL_NAME,
] as const;

/**
 * Cameron's own writes: the only recorded calls known to change the owner's data. Any other one is
 * a connected server's tool, and Cameron can't tell its reads from its writes.
 */
export const OWN_WRITE_TOOL_NAMES: readonly string[] = [
  ...GATED_TOOL_NAMES,
  ...ANNOUNCED_TOOL_NAMES,
];

/** Whether a recorded call was to a connected server's tool. */
export function isConnectedTool(name: string): boolean {
  return !OWN_WRITE_TOOL_NAMES.includes(name);
}

/** A built-in write. For "does this call pause?", use {@link requiresApproval}. */
export function isGatedTool(name: string): boolean {
  return (GATED_TOOL_NAMES as readonly string[]).includes(name);
}

/** Whether a call to this tool pauses for approval. Unknown names do. */
export function requiresApproval(name: string): boolean {
  return isGatedTool(name) || !(UNGATED_TOOL_NAMES as readonly string[]).includes(name);
}

/**
 * Writes the owner can never pre-approve: `delete_transaction` is a hard delete, no undo; a run
 * must never create or change tasks unattended (`create_task`, `update_task`).
 */
export const NEVER_GRANTABLE_TOOL_NAMES = [
  "delete_transaction",
  "create_task",
  "update_task",
] as const;

export function isNeverGrantable(name: string): boolean {
  return (NEVER_GRANTABLE_TOOL_NAMES as readonly string[]).includes(name);
}

/**
 * Whether a call pauses in a run that has the owner's grants (docs/GRANTS.md). A never-grantable
 * tool pauses whatever it is given.
 */
export function pausesFor(name: string, preApproved: ReadonlySet<string>): boolean {
  if (isNeverGrantable(name)) return true;
  return requiresApproval(name) && !preApproved.has(name);
}
