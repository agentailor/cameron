/**
 * Which renderer draws each built-in tool's arguments and result.
 *
 * A closed catalog with an open fallback: tools listed here get a purpose-built view, and
 * everything else — every MCP tool, anything added later — falls through to `json`. Adding a
 * tool needs no entry; it just renders as JSON until someone decides it deserves better.
 *
 * Keyed on the tool NAME rather than sniffed from the payload: predicates like `hasRows()` are
 * a second contract that drifts from the payloads they inspect, and this file can be read top
 * to bottom. `config.test.ts` pins every key to a really-registered tool so a rename can't
 * silently drop a tool back to JSON.
 *
 * Tools stay unaware of this: nothing here is imported by the tool modules.
 */

export type ArgsRenderer =
  | "sql"
  | "filters"
  | "file"
  | "expense"
  | "fields"
  | "csvPlan"
  | "txnUpdate"
  | "txnDelete"
  | "documentLog"
  | "taskDraft"
  | "json";
export type ResultRenderer =
  | "table"
  | "receipt"
  | "chart"
  | "diff"
  | "txnRows"
  | "document"
  | "memory"
  | "answer"
  | "taskValidation"
  | "taskCreated"
  | "json";

export interface ToolRenderers {
  /** null = the call has no arguments worth showing; render the name alone. */
  args: ArgsRenderer | null;
  result: ResultRenderer;
  /**
   * The result is shown outside the collapsed group. `true`: always (the user is asked to review
   * it). `"ok"`: only when it succeeded — a write the user should see, whose failures the agent
   * retries on its own.
   */
  open?: true | "ok";
}

export const TOOL_RENDERERS: Record<string, ToolRenderers> = {
  run_sql: { args: "sql", result: "table" },
  query_transactions: { args: "filters", result: "table" },
  list_categories: { args: null, result: "table" },
  describe_finance_schema: { args: null, result: "json" },
  inspect_csv: { args: "file", result: "table" },
  read_document: { args: "fields", result: "document" },
  // On the approval card: the document beside the values — see services/documentPreview.ts.
  log_from_document: { args: "documentLog", result: "receipt" },
  log_expense: { args: "expense", result: "receipt" },
  // On the approval card an edit shows its matched validation — see services/editPreview.ts.
  validate_transaction_update: { args: "txnUpdate", result: "diff" },
  update_transaction: { args: "txnUpdate", result: "diff" },
  validate_transaction_delete: { args: "txnDelete", result: "txnRows", open: true },
  delete_transaction: { args: "txnDelete", result: "txnRows" },
  create_category: { args: "fields", result: "receipt" },
  read_csv_rows: { args: "fields", result: "table" },
  // On the approval card an import shows what its validation read — see services/editPreview.ts.
  validate_csv_import: { args: "csvPlan", result: "receipt" },
  import_transactions_csv: { args: "csvPlan", result: "receipt" },
  get_config: { args: "fields", result: "receipt" },
  set_config: { args: "fields", result: "receipt" },
  // The result is a skill's markdown instructions — no purpose-built view yet, so it shows as
  // JSON. Listed anyway because an unlisted registered tool is what config.test.ts guards against.
  load_skill: { args: "fields", result: "json" },
  // Not gated, so the notice is how the owner learns a memory changed — see docs/MEMORY.md.
  remember: { args: "fields", result: "memory", open: "ok" },
  recall: { args: "fields", result: "json" },
  forget: { args: "fields", result: "memory", open: "ok" },
  // The rows arrive as an artifact, not in the result content — see ToolActivityGroup.
  render_chart: { args: "sql", result: "chart" },
  // The question and the owner's answer, kept in view: it steered what the run did next.
  ask_owner: { args: "fields", result: "answer", open: true },
  // Tasks of your own. The approval card shows the matched validation (editPreview.ts); the
  // created task stays in view with its way to the task's page.
  list_tasks: { args: null, result: "json" },
  load_task: { args: "fields", result: "json" },
  validate_task: { args: "fields", result: "taskValidation" },
  create_task: { args: "taskDraft", result: "taskCreated", open: "ok" },
  update_task: { args: "taskDraft", result: "taskCreated", open: "ok" },
};

const FALLBACK: ToolRenderers = { args: "json", result: "json" };

export function renderersFor(toolName: string | undefined): ToolRenderers {
  if (!toolName) return FALLBACK;
  return TOOL_RENDERERS[toolName] ?? FALLBACK;
}
