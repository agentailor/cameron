"use client";
import { renderersFor } from "./config";
import { SqlBlock } from "./SqlBlock";
import { ResultTable } from "./ResultTable";
import { FieldGrid } from "./FieldGrid";
import { Receipt } from "./Receipt";
import { TransactionDiff, hasDiff } from "./TransactionDiff";
import { TransactionRows, NotValidated } from "./TransactionRows";
import { DocumentReading } from "./DocumentReading";
import { DocumentLogPreview } from "./DocumentLogPreview";
import { MemoryNotice, isMemoryChange } from "./MemoryNotice";
import { QuestionAnswer, isQuestionAnswer } from "./QuestionAnswer";
import { CsvAmounts, hasCsvAmounts } from "./CsvAmounts";
import { TaskCreated, TaskDraftPreview, TaskValidation, isTaskCreated } from "./TaskDraft";

/**
 * Dispatch from the catalog in `config.ts` to a component. A tool with no entry renders as JSON.
 * The agent never picks the presentation — the payload selects a renderer the client owns.
 */

/** Every array key a read tool puts its rows under. */
const ROW_KEYS = ["rows", "transactions", "categories", "sampleRows", "items"];
const hasRows = (p: Record<string, unknown>) =>
  ROW_KEYS.some((k) => Array.isArray(p[k])) || typeof p.rowCount === "number";

/** Capped height — a schema dump is thousands of characters. */
const Json = ({ value }: { value: unknown }) => (
  <div className="bg-inset max-h-96 overflow-auto rounded-md">
    <pre className="text-inset-foreground m-0 px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre">
      {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
    </pre>
  </div>
);

type Args = Record<string, unknown>;

/**
 * Tool-call ARGUMENTS — what the agent is asking to do. On the approval card (`gate`) a
 * transaction edit shows its matched validation instead: its own arguments are only ids.
 */
export const ToolArgs = ({
  toolName,
  args,
  gate = false,
  preview = null,
}: {
  toolName: string;
  args: Args;
  gate?: boolean;
  preview?: Args | null;
}) => {
  const { args: kind } = renderersFor(toolName);
  if (kind === null) return null;

  switch (kind) {
    case "sql": {
      const q = typeof args.query === "string" ? args.query : "";
      return q ? <SqlBlock sql={q} /> : <Json value={args} />;
    }
    case "expense":
      return <FieldGrid args={args} lead="amount" />;
    case "txnUpdate": {
      if (gate) {
        return preview && hasDiff(preview) ? (
          <TransactionDiff before={preview.before} after={preview.after} />
        ) : (
          <NotValidated />
        );
      }
      const { changes, ...rest } = args;
      return <FieldGrid args={{ ...rest, ...(changes as Args | undefined) }} />;
    }
    case "txnDelete": {
      if (gate) return preview ? <TransactionRows payload={preview} /> : <NotValidated />;
      const ids = Array.isArray(args.ids) ? args.ids : [];
      return <FieldGrid args={{ transactions: ids.length, ids: ids.join(", ") }} />;
    }
    case "documentLog":
      return <DocumentLogPreview args={args} reading={preview} />;
    case "taskDraft":
      return gate ? <TaskDraftPreview args={args} preview={preview} /> : <FieldGrid args={args} />;
    case "csvPlan":
      if (!gate) return <FieldGrid args={args} />;
      return (
        <div className="space-y-3">
          {preview ? hasCsvAmounts(preview) && <CsvAmounts payload={preview} /> : <NotValidated />}
          <FieldGrid args={args} />
        </div>
      );
    case "filters":
    case "fields":
    case "file":
      return <FieldGrid args={args} />;
    default:
      return <Json value={args} />;
  }
};

/** Tool RESULT — what came back. */
export const ToolResult = ({ toolName, content }: { toolName?: string; content: string }) => {
  const { result: kind } = renderersFor(toolName);

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return <Json value={content} />;
  }

  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const p = parsed as Record<string, unknown>;
    // An error payload never looks like the tool's success shape — show it plainly.
    if (typeof p.error === "string") {
      // csvImport puts the human-readable text in `message` and a code in `error`.
      const text = typeof p.message === "string" ? p.message : p.error;
      return (
        <div className="border-destructive/40 bg-destructive/6 text-foreground/80 rounded-lg border px-3.5 py-3 text-[13px] leading-relaxed">
          {text}
        </div>
      );
    }
    // "No rows returned" must mean the tool returned none — not that this renderer failed to
    // find them. An unrecognised shape is JSON, not an empty table.
    if (kind === "table" && hasRows(p)) return <ResultTable payload={p} />;
    if (kind === "receipt" && hasCsvAmounts(p)) {
      const { amounts: _amounts, ...rest } = p;
      void _amounts;
      return (
        <div className="space-y-3">
          <CsvAmounts payload={p} />
          <Receipt payload={rest} />
        </div>
      );
    }
    if (kind === "receipt") return <Receipt payload={p} />;
    if (kind === "diff" && hasDiff(p)) return <TransactionDiff before={p.before} after={p.after} />;
    if (kind === "txnRows" && Array.isArray(p.transactions)) return <TransactionRows payload={p} />;
    if (kind === "document" && typeof p.kind === "string") return <DocumentReading payload={p} />;
    if (kind === "memory" && isMemoryChange(p)) return <MemoryNotice payload={p} />;
    if (kind === "answer" && isQuestionAnswer(p)) return <QuestionAnswer payload={p} />;
    if (kind === "taskValidation" && Array.isArray(p.problems))
      return <TaskValidation payload={p} />;
    if (kind === "taskCreated" && isTaskCreated(p)) return <TaskCreated payload={p} />;
  }

  return <Json value={parsed} />;
};

export { renderersFor, TOOL_RENDERERS } from "./config";
