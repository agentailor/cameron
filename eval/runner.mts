import {
  AIMessage,
  HumanMessage,
  ToolMessage,
  isAIMessage,
  isToolMessage,
} from "@langchain/core/messages";
import type { BaseMessage } from "@langchain/core/messages";
import { randomUUID } from "node:crypto";
import {
  readPendingBatch,
  resolveDecisions,
  toResumeCommand,
  type GraphSnapshot,
  type PendingBatch,
} from "../src/services/approvalDecisions.ts";
import {
  declineAll,
  readPendingElicitations,
  resolveElicitationAnswers,
  toElicitationResume,
  type RawInterrupt,
} from "../src/services/elicitationAnswers.ts";
import {
  readPendingQuestions,
  resolveQuestionAnswers,
  toAnswersResume,
} from "../src/services/ownerQuestionAnswers.ts";
import type { PendingElicitation } from "../src/lib/mcp/elicitation.ts";
import type { OwnerAnswer, PendingQuestion } from "../src/lib/questions/ownerQuestion.ts";
import { ELICITATION_OUTCOMES_KEY } from "../src/lib/agent/elicitationNotes.ts";
import { MODEL_MARK_KEY } from "../src/lib/agent/modelMark.ts";
import { withCurrentDate } from "../src/lib/agent/messageContext.ts";
import { LIMITS } from "./config.mts";
import { answerQuestion, runSimulatedConversation } from "./simulatedUser.mts";
import { questionText } from "./simulatedUser.prompt.mts";
import type {
  ApprovalPolicy,
  AskedQuestion,
  ConversationTurn,
  EvalCase,
  HistoryMessage,
  Inconclusive,
  RunCapture,
  SimulatedUser,
  ThreadCapture,
  ToolCall,
  ToolResult,
  TokenUsage,
} from "./types.mts";

/**
 * Runs a case against the real agent and captures what it did.
 *
 * Capture is not magic: `agent.invoke()` returns the whole message list for the run, so the
 * trajectory is just the tool calls and tool results read back out of it.
 */

function flatten(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((b): b is { type: string; text: string } => (b as { type?: string })?.type === "text")
      .map((b) => b.text)
      .join("");
  }
  return "";
}

type Agent = {
  invoke: (input: unknown, config: unknown) => Promise<{ messages: BaseMessage[] }>;
  graph: { getState: (config: unknown) => Promise<unknown> };
};

/** Walk a message list into trajectory + tool results, appending to what's already captured. */
function collect(messages: BaseMessage[], trajectory: ToolCall[], toolResults: ToolResult[]): void {
  for (const m of messages) {
    if (isAIMessage(m)) {
      for (const tc of m.tool_calls ?? []) trajectory.push({ name: tc.name, args: tc.args });
    }
    if (isToolMessage(m)) {
      toolResults.push({ name: m.name ?? "unknown", content: flatten(m.content) });
    }
  }
}

function toMessage(m: HistoryMessage): BaseMessage {
  if (m.role === "user") return new HumanMessage(m.text);
  if (m.role === "tool") {
    return new ToolMessage({ content: m.text, tool_call_id: m.toolCallId, name: m.name });
  }
  return new AIMessage({
    content: m.text,
    ...(m.model ? { additional_kwargs: { [MODEL_MARK_KEY]: m.model } } : {}),
    tool_calls: (m.toolCalls ?? []).map((c) => ({ ...c, type: "tool_call" as const })),
  });
}

/** Add what these messages' model calls used, for providers that report it. */
function addUsage(total: TokenUsage, messages: BaseMessage[]): void {
  for (const m of messages) {
    if (!isAIMessage(m) || !m.usage_metadata) continue;
    total.input += m.usage_metadata.input_tokens;
    total.output += m.usage_metadata.output_tokens;
    total.cacheRead += m.usage_metadata.input_token_details?.cache_read ?? 0;
  }
}

/** Last AI message with non-empty text — the answer the user would actually read. */
function lastAssistantText(messages: BaseMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!isAIMessage(m)) continue;
    const text = flatten(m.content);
    if (text.trim()) return text;
  }
  return "";
}

/** The agent's text after the last tool result (or message to it); "" when it ended silently. */
function closingTextOf(messages: BaseMessage[]): string {
  const parts: string[] = [];
  for (let i = messages.length - 1; i >= 0 && isAIMessage(messages[i]); i--) {
    parts.unshift(flatten(messages[i].content));
  }
  return parts.join("\n").trim();
}

/**
 * Read the batch the graph is paused on, exactly the way the app does (`readPendingBatch`, shared
 * with src/services/agentService.ts). An empty batch means nothing is pending — which for an
 * approval case is itself the finding: the mutation never hit the gate.
 */
async function pendingBatch(agent: Agent, threadId: string): Promise<PendingBatch> {
  const snapshot = await agent.graph.getState({ configurable: { thread_id: threadId } });
  return readPendingBatch(snapshot as GraphSnapshot);
}

/** A connected server's questions and Cameron's own, read the way the app reads them. */
async function pendingQuestions(
  agent: Agent,
  threadId: string,
): Promise<{ asked: PendingElicitation[]; owner: PendingQuestion[] }> {
  const snapshot = (await agent.graph.getState({ configurable: { thread_id: threadId } })) as {
    tasks?: { interrupts?: RawInterrupt[] }[];
    values?: { messages?: BaseMessage[] };
  };
  const interrupts = (snapshot.tasks ?? []).flatMap((t) => t.interrupts ?? []);
  return {
    asked: readPendingElicitations(interrupts, snapshot.values?.messages ?? []),
    owner: readPendingQuestions(interrupts),
  };
}

const callsOf = (batch: PendingBatch): ToolCall[] =>
  batch.actionRequests.map((a) => ({ name: a.name, args: a.args as Record<string, unknown> }));

/** Answer one batch through the app's own resolver, so the model sees what the UI would send. */
function resumeFor(
  policy: ApprovalPolicy,
  batch: PendingBatch,
): ReturnType<typeof toResumeCommand> {
  const decide = typeof policy === "string" ? () => policy : policy.decide;
  const decisions = Object.fromEntries(
    batch.pausedCalls.map((c) => [
      c.id,
      decide({ name: c.name, args: c.args as Record<string, unknown> }),
    ]),
  );
  const resolved = resolveDecisions({ ...batch, decisions });
  if (!resolved.ok) throw new Error(`approval resume refused: ${resolved.error}`);
  return toResumeCommand(resolved.decisions);
}

/**
 * The owner's message as the app sends it: today's date first (messageContext.ts). A task-run
 * case's prompt is already the run's framing, which names its own day, so it goes as is.
 */
async function asOwnerMessage(text: string): Promise<string> {
  // Imported here: the config repository binds DATABASE_URL at load, set only once run.mts starts.
  const { ownerTimezone } = await import("../src/lib/config/timezone.ts");
  return withCurrentDate(text, { at: new Date(), ...(await ownerTimezone()) });
}

/**
 * Builds the agent for one message. The app rebuilds it per message (tools such as `recall` list
 * what was in the database when the message started), so the eval does too: a memory saved in one
 * thread must be visible to the next exactly as it would be in the app.
 */
export type AgentFactory = () => Promise<Agent>;

export async function runCase(agentFor: AgentFactory, testCase: EvalCase): Promise<RunCapture> {
  const isTask = testCase.runsAs === "task";
  const trajectory: ToolCall[] = [];
  const toolResults: ToolResult[] = [];
  const interrupts: ToolCall[] = [];
  const interruptBatches: ToolCall[][] = [];
  const questions: AskedQuestion[] = [];
  // Set when a question couldn't be answered from the facts: the run is inconclusive, not graded.
  let questionInconclusive: Inconclusive | undefined;

  const usage: TokenUsage = { input: 0, output: 0, cacheRead: 0 };
  let finalText = "";
  let closingText = "";
  let pausedAtEnd = false;

  const multiThread = (testCase.threads?.length ?? 0) > 0;
  const threadCaptures: ThreadCapture[] = [];
  const conversation: ConversationTurn[] = [];

  // Separate from the per-turn budget: a conversation of unknown length would otherwise abort
  // mid-flight and surface as a throw, i.e. as an agent crash.
  const deadline = AbortSignal.timeout(LIMITS.conversationTimeoutMs);

  /** One conversation on its own thread. Returns why it was inconclusive, if it was. */
  async function runThread(
    opening: string,
    user: SimulatedUser | undefined,
    index: number,
  ): Promise<Inconclusive | undefined> {
    const threadId = `${testCase.id}-${index + 1}-${randomUUID()}`;
    const scoped: ThreadCapture = {
      finalText: "",
      trajectory: [],
      toolResults: [],
      interrupts: [],
    };
    threadCaptures.push(scoped);

    // Taken after each message is sent, so a card sits where it was asked in the transcript.
    const cards: ConversationTurn[] = [];
    const takeCards = () => cards.splice(0);

    // Each invoke returns the WHOLE thread; `seen` is the cursor past what's already collected.
    let seen = 0;

    /** Collect `fresh` into the run's capture and this thread's. */
    function take(fresh: BaseMessage[]): void {
      collect(fresh, trajectory, toolResults);
      collect(fresh, scoped.trajectory, scoped.toolResults);
      addUsage(usage, fresh);
      const text = lastAssistantText(fresh);
      finalText = text || finalText;
      scoped.finalText = text || scoped.finalText;
    }

    const asSent = (text: string) => (isTask ? text : asOwnerMessage(text));

    /** One user message in, the agent's reply out, approval interrupts settled. */
    async function send(text: string): Promise<string> {
      const agent = await agentFor();
      // Fresh per invoke: each resume is a run of its own in the app, with its own time limit.
      const configNow = () => ({
        configurable: { thread_id: threadId },
        recursionLimit: testCase.turnLimits?.recursionLimit ?? LIMITS.recursionLimit,
        signal: AbortSignal.any([
          deadline,
          AbortSignal.timeout(testCase.turnLimits?.timeoutMs ?? LIMITS.timeoutMs),
        ]),
      });

      // A case with a history continues it: nothing new is said, and its own calls aren't collected.
      const input = testCase.history?.map(toMessage) ?? [new HumanMessage(await asSent(text))];
      if (testCase.history) seen = input.length;
      let result: { messages: BaseMessage[] };
      try {
        result = await agent.invoke({ messages: input }, configNow());
      } catch (err) {
        // What a long turn did before it hit a limit is evidence too; keep it beside the error.
        if (testCase.history) {
          const state = (await agent.graph.getState({
            configurable: { thread_id: threadId },
          })) as { values?: { messages?: BaseMessage[] } };
          take((state.values?.messages ?? []).slice(seen));
        }
        throw err;
      }
      let fresh = result.messages.slice(seen);
      take(fresh);
      seen = result.messages.length;
      let turnText = lastAssistantText(fresh);

      // With `approval` set the gate is live, so a gated call pauses; a connected server's question
      // can pause any case, and no one is here to answer it, so it is declined. A turn can pause
      // more than once, in either way and in any order, so each round answers whatever is pending
      // now until nothing is. See "Approval cases" in eval/README.md.
      const empty: PendingBatch = { actionRequests: [], pausedCalls: [] };
      let batch = testCase.approval ? await pendingBatch(agent, threadId) : empty;
      const record = () => {
        if (batch.actionRequests.length === 0) return;
        interrupts.push(...callsOf(batch));
        scoped.interrupts.push(...callsOf(batch));
        interruptBatches.push(callsOf(batch));
      };
      record();

      for (let guard = 0; guard < LIMITS.recursionLimit; guard++) {
        if (testCase.approval && batch.actionRequests.length > 0) {
          result = await agent.invoke(resumeFor(testCase.approval, batch), configNow());
        } else {
          // A server's questions are declined; Cameron's are answered by the case's policy. Both
          // go in one resume, as the run page sends them.
          const { asked, owner } = await pendingQuestions(agent, threadId);
          if (asked.length === 0 && owner.length === 0) break;
          // What Cameron wrote above the cards: the owner reads it with them.
          const said = lastAssistantText(fresh);
          if (owner.length > 0 && said) cards.push({ role: "assistant", text: said });
          // No one to answer: the chat ends waiting on the card, as the app's would.
          if (owner.length > 0 && !isTask && !testCase.questions && !user) {
            for (const { question } of owner) {
              questions.push({ question });
              cards.push({ role: "assistant", text: questionText(question) });
            }
            break;
          }
          const resume: Record<string, unknown> = {};
          let outcomes = {};
          if (asked.length > 0) {
            const resolved = resolveElicitationAnswers({
              pending: asked,
              answers: declineAll(asked),
            });
            if (!resolved.ok) throw new Error(`elicitation decline refused: ${resolved.error}`);
            Object.assign(resume, resolved.resume);
            outcomes = { [ELICITATION_OUTCOMES_KEY]: resolved.outcomes };
          }
          if (owner.length > 0) {
            const answers: Record<string, OwnerAnswer> = {};
            for (const q of owner) {
              const answered = await answerOwnerQuestion(q, said);
              if ("inconclusive" in answered) {
                questionInconclusive = answered.inconclusive;
                return turnText;
              }
              answers[q.interruptId] = answered.answer;
            }
            const resolved = resolveQuestionAnswers({ pending: owner, answers });
            if (!resolved.ok) throw new Error(`question answers refused: ${resolved.error}`);
            Object.assign(resume, resolved.resume);
          }
          result = await agent.invoke(
            asked.length > 0 && owner.length === 0
              ? toElicitationResume(resume as never)
              : toAnswersResume(resume),
            { ...configNow(), configurable: { thread_id: threadId, ...outcomes } },
          );
        }
        fresh = result.messages.slice(seen);
        take(fresh);
        seen = result.messages.length;
        turnText = lastAssistantText(fresh) || turnText;

        batch = testCase.approval ? await pendingBatch(agent, threadId) : empty;
        record();
      }

      closingText = closingTextOf(result.messages);

      // Still pending: the agent is waiting, not finished — a distinction `trajectory` can't make.
      if (testCase.approval) pausedAtEnd = batch.actionRequests.length > 0;

      return turnText;
    }

    /** One of Cameron's questions, answered by the case's policy and recorded. */
    async function answerOwnerQuestion(
      pending: PendingQuestion,
      context: string,
    ): Promise<{ answer: OwnerAnswer } | { inconclusive: Inconclusive }> {
      const policy = testCase.questions ?? (!isTask && user ? "simulated" : undefined);
      if (!policy) throw new Error(`${testCase.id}: ask_owner asked, but the case has no policy`);
      const { question } = pending;
      let answer: OwnerAnswer;
      let said: string;
      if (policy === "simulated") {
        if (!user) throw new Error(`${testCase.id}: questions "simulated" needs a user`);
        const answered = await answerQuestion(user, question, context);
        if ("inconclusive" in answered) return answered;
        answer = answered.answer;
        said = answered.reply;
      } else {
        answer = policy.answer(question);
        said =
          answer.action === "decline"
            ? "(declined)"
            : "choice" in answer
              ? answer.choice
              : answer.text;
      }
      questions.push({ question, answer });
      cards.push(
        { role: "assistant", text: questionText(question) },
        { role: "user", text: said, source: policy === "simulated" ? "simulated" : "fixed" },
      );
      return { answer };
    }

    const mark = (turns: ConversationTurn[]) =>
      multiThread ? turns.map((t) => ({ ...t, thread: index + 1 })) : turns;

    // A task-run case has no conversation: its user only answers questions.
    if (user && !isTask) {
      const simulated = await runSimulatedConversation({
        user,
        opening,
        hooks: { send, stopped: () => questionInconclusive, cards: takeCards },
        threadId,
      });
      conversation.push(...mark(simulated.conversation));
      return simulated.inconclusive;
    }

    const reply = await send(opening);
    const asked = takeCards();
    if (questionInconclusive || !multiThread) conversation.push(...mark(asked));
    if (questionInconclusive) return questionInconclusive;
    // A single-turn first thread is already shown as the case's `prompt`; later threads are not.
    if (multiThread) {
      conversation.push(
        ...mark([
          { role: "user", text: opening, source: "fixed" },
          ...asked,
          { role: "assistant", text: reply },
        ]),
      );
    }
    return undefined;
  }

  const base = () => ({
    finalText,
    closingText,
    trajectory,
    toolResults,
    interrupts,
    interruptBatches,
    pausedAtEnd,
    ...(usage.input > 0 ? { usage } : {}),
    ...(questions.length ? { questions } : {}),
    ...(conversation.length ? { conversation } : {}),
    ...(multiThread ? { threads: threadCaptures } : {}),
  });

  try {
    const plan = [{ prompt: testCase.prompt, user: testCase.user }, ...(testCase.threads ?? [])];
    for (const [index, thread] of plan.entries()) {
      const inconclusive = await runThread(thread.prompt, thread.user, index);
      // A later thread tests what survived this one; without its evidence there's nothing to grade.
      if (inconclusive) return { ...base(), inconclusive };
    }
    return base();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Running out of the conversation budget is the harness giving up, not the agent crashing.
    if (deadline.aborted && hasSimulatedUser(testCase)) {
      return {
        ...base(),
        inconclusive: {
          reason: "conversation-timeout",
          detail: `the conversation exceeded ${LIMITS.conversationTimeoutMs / 1000}s`,
        },
      };
    }
    return { ...base(), error: message };
  }
}

/** Whether any thread is a simulated conversation (only those have an open-ended length). */
function hasSimulatedUser(testCase: EvalCase): boolean {
  return Boolean(testCase.user) || (testCase.threads ?? []).some((t) => t.user);
}
