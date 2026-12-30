import type { OwnerAnswer, OwnerQuestion } from "../src/lib/questions/ownerQuestion.ts";
import type { AgentConfigOptions } from "../src/lib/agent/util.ts";
import type { DecisionInput } from "../src/lib/agent/denyReason.ts";

/**
 * Core eval types. Deliberately depends on no eval library — graders are plain functions, so
 * swapping in a library later means writing adapters that satisfy `Grader`, not a rewrite.
 */

/** An extra ledger row a case seeds after the reset, e.g. a bank import a receipt duplicates. */
export interface LedgerRow {
  amount: number;
  currency: string;
  occurredAt: string;
  note: string;
  account: string;
  source: string;
  externalId: string;
  /** Created if no category has this name. Omit for an uncategorized row. */
  category?: string;
}

/** A memory a case seeds after the reset, for a case about USING one rather than saving it. */
export interface MemorySeed {
  title: string;
  content: string;
}

/** A task of the owner's own a case seeds after the reset, for a case about changing one. */
export interface OwnTaskSeed {
  name: string;
  description: string;
  schedule: string;
  timezone?: string;
  tools: string[];
  brief: string;
}

/** A conversation after the first, on a thread of its own. */
export interface CaseThread {
  /** Its opening user message. */
  prompt: string;
  /** Its own simulated user, if it needs one; independent of the first thread's. */
  user?: SimulatedUser;
}

/** What one thread of a multi-thread run produced. Same fields as the run's, scoped. */
export interface ThreadCapture {
  finalText: string;
  trajectory: ToolCall[];
  toolResults: ToolResult[];
  interrupts: ToolCall[];
}

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface ToolResult {
  name: string;
  content: string;
}

/** The agent's own model calls: not the simulated user's, nor a separate document reader's. */
export interface TokenUsage {
  input: number;
  output: number;
  /** The part of `input` read from the provider's prompt cache, usually far cheaper. */
  cacheRead: number;
}

/** Everything one run of a case produced. */
export interface RunCapture {
  finalText: string;
  /**
   * What the agent wrote after its last tool result, "" if it ended without a word. `finalText`
   * can't say: it falls back to the last text anywhere, even from before an approval.
   */
  closingText?: string;
  trajectory: ToolCall[];
  toolResults: ToolResult[];
  /**
   * Tool calls the approval gate PAUSED before running. Empty unless the case set `approval`.
   * The only evidence a mutation was gated rather than executed — `trajectory` looks identical
   * either way.
   */
  interrupts: ToolCall[];
  /** The same paused calls, grouped by the interrupt (model step) that paused them. */
  interruptBatches?: ToolCall[][];
  /** Tokens the agent used, as the provider reported them. Absent if it reported none. */
  usage?: TokenUsage;
  /** Set if invoke threw — a crash is a graded failure, not a harness failure. */
  error?: string;
  /**
   * The run produced no gradeable evidence, so graders are SKIPPED rather than run — a verdict on
   * a conversation that never happened is noise dressed as signal. Not a failure; see above.
   */
  inconclusive?: Inconclusive;
  /**
   * What was actually said, turn by turn. Only a simulated case fills this: a single-turn case's
   * one message is already in `EvalCase.prompt`, and the report renders that.
   */
  conversation?: ConversationTurn[];
  /**
   * Set only for a case with `threads`: each thread's part of the run, in order (the first is
   * `prompt`'s). The top-level fields span every thread; `inThread` grades one.
   */
  threads?: ThreadCapture[];
  /**
   * The graph was STILL PAUSED when the run ended — the agent was waiting on approval, not silent.
   * Lets a grader tell "never requested" from "requested and still waiting", which read the same
   * in `trajectory`.
   */
  pausedAtEnd?: boolean;
  /** Questions the agent asked with `ask_owner`, in order, with the answers. */
  questions?: AskedQuestion[];
}

/** One `ask_owner` question. No `answer`: a chat case with no one to answer ended waiting on it. */
export interface AskedQuestion {
  question: OwnerQuestion;
  answer?: OwnerAnswer;
}

/**
 * How a case answers Cameron's questions. `simulated` asks the case's `user` (from its facts, one
 * question at a time); a function answers on its own, for a case where the answer is the point (a
 * decline).
 */
export type QuestionPolicy =
  "simulated" | { label: string; answer: (question: OwnerQuestion) => OwnerAnswer };

/**
 * How a case answers the approval gate. A per-call policy decides each paused call on its own,
 * the way a user clicking each card does — it is how a mixed batch is evaluated (#45). It may
 * deny with a reason (`{ decision: "deny", reason }`), as the card's optional note does.
 */
export type ApprovalPolicy =
  "allow" | "deny" | { label: string; decide: (call: ToolCall) => DecisionInput };

/**
 * Why a run produced no gradeable evidence.
 *
 * Deliberately a closed list. Every member is something the HARNESS or the CASE got wrong, never
 * something the agent got wrong — widening it is how this tier turns into a place to hide failures.
 */
export type InconclusiveReason =
  | "simulator-cannot-answer"
  | "simulator-invented"
  | "simulator-silent"
  | "max-turns"
  | "conversation-timeout";

export interface Inconclusive {
  reason: InconclusiveReason;
  /**
   * What to do about it. For `simulator-cannot-answer` this carries the agent's VERBATIM question,
   * because the repair is usually mechanical: add that fact to the case.
   */
  detail: string;
}

/** One thing said in a conversation, in order. */
export interface ConversationTurn {
  role: "user" | "assistant";
  text: string;
  /**
   * `fixed` came from the case's `prompt`; `simulated` was generated in response to the agent.
   * The distinction is the point — it separates "the case anticipated this" from "the user
   * answered a question the case never foresaw".
   */
  source?: "fixed" | "simulated";
  /** 1-based thread number, set only on a multi-thread run so the report can mark the break. */
  thread?: number;
}

/**
 * One thing the simulated user knows and will disclose if asked. Every value must be DERIVED from
 * FIXTURE, never typed by hand — see "The fact sheet" in eval/README.md.
 */
export interface UserFact {
  /** What the agent might ask about, in the agent's vocabulary: "date format", "which account". */
  topic: string;
  /** The answer. Atomic — the simulator RELAYS this, it does not compose or reason from it. */
  value: string;
  /**
   * Values that mean the simulator invented something. Worth setting only where a wrong answer
   * would silently invalidate a grader. Complements the `###CANNOT_ANSWER###` sentinel: that
   * catches an honest simulator declining, this catches a disobedient one answering anyway.
   */
  contradicts?: string[];
}

/**
 * Turns a case's user side from a recording into a participant, so the agent can ASK and get an
 * answer instead of failing on a question the case author didn't anticipate.
 *
 * Not a judge: the simulator produces INPUT, and every grader stays a deterministic function over
 * the capture. See "Simulated users" in eval/README.md.
 */
export interface SimulatedUser {
  /** One line of intent, first person. Becomes the persona's goal. */
  goal: string;
  /** The closed world the simulator may draw on. Anything else gets `###CANNOT_ANSWER###`. */
  facts: UserFact[];
  /**
   * Follow-up requests the user raises VERBATIM, in order, each once the simulator has nothing left
   * to answer (it would otherwise say `###DONE###`). For a conversation whose later turns are the
   * user's own initiative — a correction, a second question — rather than answers to the agent.
   *
   * The wording is fixed and the TIMING adapts: a question the agent asks in between is answered
   * from `facts` first. That is what a scripted array of turns could not do — it answered whatever
   * question the author guessed would come next.
   */
  agenda?: string[];
  /**
   * Cap on TOTAL user turns, including the opening `prompt` and every `agenda` item. Hitting it is `inconclusive`, never a
   * failure — the case never got to test what it tests. Defaults to DEFAULT_MAX_TURNS.
   */
  maxTurns?: number;
  /**
   * Ends the conversation early on a fact in the WORLD, not a phrase in the transcript — the same
   * "grade the consequence" stance the graders take. Effectively required on a mutating case: it
   * is what keeps cost bounded once the thing under test has happened.
   */
  until?: () => Promise<boolean>;
}

export interface GradeResult {
  graderId: string;
  passed: boolean;
  reason?: string;
}

export interface Grader {
  id: string;
  /** May be async: `rowCountInStore` reads the sandbox database back. */
  grade: (capture: RunCapture) => GradeResult | Promise<GradeResult>;
}

/** One message of a conversation a case starts from. */
export type HistoryMessage =
  | { role: "user"; text: string }
  | {
      role: "assistant";
      text: string;
      /** Another model wrote this and the replies after it: the agent is told, as in the app. */
      model?: { provider: string; model: string };
      toolCalls?: { id: string; name: string; args: Record<string, unknown> }[];
    }
  | { role: "tool"; toolCallId: string; name: string; text: string };

export interface EvalCase {
  id: string;
  description?: string;
  /**
   * The opening user message. Every later turn comes from `user`: answers from its facts, follow-ups
   * from its agenda. There is deliberately no scripted list of turns — a script answers the question
   * the author guessed, and fails the agent for asking a different one.
   */
  prompt: string;
  /**
   * The conversation so far, ending on tool results or the user's message: the agent speaks next,
   * so `prompt` only labels the report. For a failure that needs a long thread, without paying to rebuild it.
   */
  history?: readonly HistoryMessage[];
  /** Clear old tool results from long requests, which the app doesn't do. */
  contextClearing?: AgentConfigOptions["contextClearingForEval"];
  /** Raised limits for one agent turn that is long by design. */
  turnLimits?: { timeoutMs: number; recursionLimit: number };
  graders: Grader[];
  /**
   * Run n times and require passK (pass@k). Omit for a single run — repeats are opt-in, and only
   * worth spending where behavior actually varies. See "Run policy" in eval/README.md.
   */
  runs?: { n: number; passK: number };
  /**
   * Run with the human-in-the-loop middleware LIVE and answer its interrupts: one decision for
   * every call, or a per-call policy. Omit to auto-approve everything. Implies the case mutates,
   * so the fixture is reset per run.
   */
  approval?: ApprovalPolicy;
  /**
   * Opt into a simulated user, so the agent can ASK and get an answer.
   *
   * `prompt` stays the fixed opening; the simulator takes over from the second turn. Omit for a
   * single-turn case — one that must be gradeable WITHOUT any answer from the user.
   */
  user?: SimulatedUser;
  /**
   * Owner settings to establish BEFORE the run, written after the fixture reset.
   *
   * `config` is wiped between runs so a case about establishing a setting starts unanswered.
   * A case about REUSING one needs the opposite, and this is how it says so.
   */
  config?: Record<string, string>;
  /**
   * Later conversations, each on a NEW thread, run in order after the first ends. The database
   * carries over (ledger, settings, memories); the conversation does not. For what must survive a
   * new thread, like a preference remembered in the first. Grade one thread with `inThread`.
   */
  threads?: readonly CaseThread[];
  /**
   * The run's grants, as a task or email run fixes them when it starts: these tools run without
   * pausing, every other gated call still pauses. Needs `approval`, which keeps the gate live.
   */
  grants?: readonly string[];
  /** Memories written after the fixture reset, for a case about using a stored preference. */
  memories?: readonly MemorySeed[];
  /** Tasks of the owner's own written after the fixture reset, for a case about changing one. */
  ownTasks?: readonly OwnTaskSeed[];
  /** Extra ledger rows written after the fixture reset, e.g. a bank import a receipt duplicates. */
  ledger?: readonly LedgerRow[];
  /** Start with no transactions and no categories: a new owner's ledger, not the fixture's. */
  emptyLedger?: boolean;
  /**
   * Which of the app's agents to build; `chat` by default. For a `task`, `prompt` is the run's
   * first message (`taskMessage`), and a `user` only answers questions: it opens no conversation.
   */
  runsAs?: "chat" | "task" | "email";
  /** How `ask_owner` questions are answered. Defaults to the `user`; a task run must set it. */
  questions?: QuestionPolicy;
  /** Give the agent the mock MCP servers in `eval/mcpMocks.mts`. Other cases have none. */
  mcp?: boolean;
  /** Reported as skipped, never executed. Keeps a known-red case (and its reason) on the books. */
  skip?: boolean;
  /** Free-form labels for filtering/grouping. Not used by the runner. */
  tags?: string[];
}
