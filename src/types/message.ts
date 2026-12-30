import type { ReleaseChange } from "@/lib/agent/release";
import type { ModelMark } from "@/types/model";
import type {
  ElicitationAnswers,
  ElicitationResponses,
  PendingElicitation,
} from "@/lib/mcp/elicitation";
import type { OwnerAnswer, PendingQuestion, QuestionAnswers } from "@/lib/questions/ownerQuestion";
import type { ApprovalDecision, DecisionInput } from "@/lib/agent/denyReason";

export interface Thread {
  id: string;
  title?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FileAttachment {
  url: string;
  key: string;
  name: string;
  type: string;
  size: number;
}

/** One human decision on one gated tool call; on the wire a denial may carry a reason. */
export type { ApprovalDecision, DecisionInput };

export interface MessageOptions {
  tools?: string[];
  /** Resume a paused batch: one decision per pending tool call, keyed by call id. */
  decisions?: Record<string, DecisionInput>;
  /** Resume a call a server paused with a question: answers keyed by interrupt id. */
  answers?: ElicitationAnswers;
  /** Answer Cameron's own questions (`ask_owner`), keyed by interrupt id. */
  questions?: QuestionAnswers;
  /**
   * With `decisions`: tools of approved calls that chat may run without asking from the next
   * message on ("Always allow in chat"). Checked on the server before anything resumes.
   */
  alwaysAllow?: string[];
  attachments?: FileAttachment[];
  /** Client-only: send into this thread instead of the hook's current one. Never serialized. */
  targetThreadId?: string;
}

export interface MessageRequest {
  threadId: string;
  type: "human";
  content: string;
  model?: string;
  tools?: string[];
}

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
  id: string;
  type: "tool_call";
}

export interface ToolCallChunk {
  name: string;
  args: string;
  index: number;
  type: "tool_call_chunk";
  id: string;
}

export interface FunctionCall {
  name: string;
  args: Record<string, unknown>;
}

export interface ContentItem {
  text?: string;
  functionCall?: FunctionCall;
  thoughtSignature?: string;
}

export interface AIMessageData {
  id: string;
  content: string | ContentItem[];
  tool_calls?: ToolCall[];
  tool_call_chunks?: ToolCallChunk[];
  additional_kwargs?: Record<string, unknown>;
  invalid_tool_calls?: unknown[];
  response_metadata?: Record<string, unknown>;
  /**
   * Ids of this message's tool calls the approval gate paused — sent once the run settles.
   * Requested but never executed is the only reliable "awaiting approval" signal; position in
   * the message list is not, since tool results and later AI text arrive after the call.
   */
  pendingToolCallIds?: string[];
  /** The model from this reply on; only on a reply where it was recorded (lib/agent/modelMark.ts). */
  model?: ModelMark;
  /** Set with `pendingToolCallIds` when the pause was asked on another release than this one. */
  releaseChange?: ReleaseChange;
  /**
   * Questions a connected server asked mid-call (MCP elicitation), sent once the run settles. A
   * call paused this way already passed the approval gate, so it is never in `pendingToolCallIds`.
   */
  pendingElicitations?: PendingElicitation[];
  /** Cameron's own questions (`ask_owner`) the thread is paused on. Never approvals. */
  pendingQuestions?: PendingQuestion[];
}

export interface ToolMessageData {
  id: string;
  content: string;
  status: string;
  /** Tool output for the client only — never sent to the model (e.g. a chart's resolved rows). */
  artifact?: unknown;
  tool_call_id: string;
  name: string;
  metadata?: Record<string, unknown>;
  additional_kwargs?: Record<string, unknown>;
  response_metadata?: Record<string, unknown>;
}

export interface BasicMessageData {
  id: string;
  content: string;
  attachments?: FileAttachment[];
  /** Human messages only: the waiting approvals and `ask_owner` questions this message replaced. */
  replacedCallIds?: string[];
  /** Error messages only: the failure's code, and the raw error behind a toggle. */
  code?: string;
  detail?: string;
}

export interface RecordedDecision {
  decision: ApprovalDecision;
  /** A denial's optional note to the agent, trimmed. */
  reason?: string;
  /** Sent to the server; no longer changeable. */
  sent: boolean;
  /** Approved, but sent alongside a denial, so it did not run (see approvalDecisions.ts). */
  heldBack?: boolean;
  /** Approved, and its tool granted to the task from now on (a task run's page only). */
  always?: boolean;
}

export interface ToolApprovalCallbacks {
  onApprove: (toolCallId: string) => void;
  /** `reason` is the owner's optional note, passed to the agent with the denial. */
  onDeny: (toolCallId: string, reason?: string) => void;
  /** Withdraw a decision recorded while the rest of its batch is still undecided. */
  onUndo: (toolCallId: string) => void;
  /** Per call id. Recorded locally first; the batch resumes only once every call has one. */
  decisions: Record<string, RecordedDecision>;
  /** Pending calls in the batch with no decision yet. */
  undecided: number;
  /** Gated calls in the current batch, decided or not. */
  batchSize: number;
  /** Approve, and grant the tool from now on: to the task (a run's page) or to chat. */
  onApproveAlways?: (toolCallId: string) => void;
  /** Whether a call of this tool may be always allowed (grantable now). */
  canAlwaysAllow?: (toolName: string) => boolean;
  /** Where "always allow" applies, shown on its button. Defaults to "for this task". */
  alwaysAllowScope?: "task" | "chat";
}

/** The state behind Cameron's questions (`ask_owner`), in chat and on the run page; see QuestionCard. */
export interface QuestionCallbacks {
  onAnswer: (interruptId: string, answer: OwnerAnswer) => void;
  onChange: (interruptId: string) => void;
  /** Per interrupt id: the recorded answer, and whether it was sent. */
  answered: Record<string, { answer: OwnerAnswer; sent: boolean }>;
  /** Questions of either kind in this pause still without an answer. */
  unanswered: number;
  busy: boolean;
  /** Where the question was asked: what may skip approval after it. Defaults to "task". */
  scope?: "task" | "chat";
}

/** The chat's side of a server's question (MCP elicitation); see ElicitationCard. */
export interface ElicitationCallbacks {
  onAnswer: (interruptId: string, responses: ElicitationResponses) => void;
  /** Per interrupt id: whether an answer is recorded, and whether it was sent. */
  answered: Record<string, { sent: boolean }>;
  /** Questions in this round still without an answer. */
  unanswered: number;
  /** A response is streaming; answering waits for it. */
  busy: boolean;
}

export interface MessageResponse {
  type: "human" | "ai" | "tool" | "error";

  data: BasicMessageData | AIMessageData | ToolMessageData;
}

export interface MultimodalMessageContent {
  type: string;
  text?: string;
  image_url?: { url: string };
}

// Content item types for checkpoint-loaded messages
export interface ImageUrlContentItem {
  type: "image_url";
  image_url?: { url: string };
  file_metadata?: FileAttachment;
  id?: string;
  name?: string;
}

export interface TextContentItem {
  type: "text";
  text: string;
  file_metadata?: FileAttachment;
}
