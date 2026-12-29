import { ensureAgent } from "@/lib/agent";
import { decisionOf } from "@/lib/agent/denyReason";
import { addChatGrants, alwaysAllowChatRefusal, chatGrantedTools } from "@/lib/chat/chatGrants";
import { ensureThread } from "@/lib/thread";
import type { MessageOptions, MessageResponse } from "@/types/message";
import * as threadRepo from "@/lib/repositories/threadRepository";
import { getCheckpointRelease, getHistory, getPendingInterrupts } from "@/lib/agent/memory";
import {
  releaseChangeForApproval,
  releaseChangeOnResume,
  releaseChangeOf,
} from "@/lib/agent/release";
import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { readPendingBatch } from "./approvalDecisions";
import { readPendingElicitations, type RawInterrupt } from "./elicitationAnswers";
import { readPendingQuestions } from "./ownerQuestionAnswers";
import type { ElicitationAction } from "@/lib/mcp/elicitation";
import { buildElicitationResume, buildResumeCommand, pendingElicitationsOf } from "./resumeInputs";
import { ELICITATION_OUTCOMES_KEY } from "@/lib/agent/elicitationNotes";
import { processAttachmentsForAI } from "@/lib/storage/content";
import { withCurrentDate } from "@/lib/agent/messageContext";
import { ownerTimezone } from "@/lib/config/timezone";
import { streamMessages, type SentBackCall, type AgentRun } from "./messageStream";
import { markPendingCalls, projectHistory } from "./historyProjection";
import { GenAiTracer } from "@/lib/tracing/genAiTracer";
import { tracingEnabled } from "@/lib/tracing/config";
import {
  RunTimedOutError,
  describeRunError,
  runErrorMessage,
  type RunError,
} from "@/lib/agent/runErrors";
import { REPLACED_CALLS_KEY } from "@/lib/agent/replacedCalls";
import { readThreadModelSettings } from "@/lib/agent/modelSettings";
import { getProviderDef } from "@/lib/config/modelSettings";
import { isThreadRunning } from "@/lib/chat/runClaims";
import { logApprovalDecisions, type ApprovalActor } from "@/lib/security/approvalLog";

/**
 * How long one chat run may take: a stuck run would hold its thread's claim and lock the chat.
 * The same as a task's default. Counted from the request, setup included, because the claim is held
 * from there. A run waiting for approval has ended, so waiting never counts.
 */
export const CHAT_RUN_TIMEOUT_MS = 10 * 60_000;

/** Decisions or answers that don't match what the thread waits on. Nothing ran, nothing failed. */
export class ResumeRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ResumeRefusedError";
  }
}

/**
 * Stream a turn (or resume a paused one) as MessageResponse chunks for the SSE route. The caller
 * holds the thread's claim (lib/chat/runClaims.ts) until the stream has ended.
 */
export async function streamResponse(params: {
  threadId: string;
  userText: string;
  opts?: MessageOptions;
  /** Who resumed the gate, for the security log. */
  actor?: ApprovalActor;
}) {
  const { threadId, userText, opts } = params;
  const signal = AbortSignal.timeout(CHAT_RUN_TIMEOUT_MS);
  await ensureThread(threadId, userText);

  // No approval-bypass is threaded through from the request. The gate is Cameron's first rule,
  // so it is not something a client can turn off — `bypassApprovalForEval` exists only for the
  // eval harness, which calls the agent factory directly. Chat's grants are the owner's stored
  // ones, read here and never taken from the request. A request may only ask to ADD one for a
  // call it approves ("always allow", checked below, applied from the next message): the gate
  // must see the same grants on the resume as when it paused, or its batch would misalign.
  // A task run's thread is resumed from its run page (lib/tasks/resumeRun.ts), and the stream
  // route refuses it.
  const granted = await chatGrantedTools();
  // The chat's own model, else the default. Never from the request.
  const modelSettings = (await readThreadModelSettings(threadId)) ?? undefined;
  const agent = await ensureAgent({
    modelSettings,
    tools: opts?.tools,
    // The owner is here: the chat is where tasks are drafted.
    ownerTasks: true,
    preApprovedTools: granted,
    // Only read for a call just approved on a card; a forged id matches no call.
    ...(opts?.decisions && {
      approvedCallIds: Object.keys(opts.decisions).filter(
        (id) => decisionOf(opts.decisions![id]) === "allow",
      ),
    }),
    recordWrites: { origin: "chat", threadId },
  });

  // A pending approval or server question resumes its interrupt; otherwise start a fresh turn.
  let inputs: unknown;
  let outcomes: Record<string, ElicitationAction> = {};
  let sentBack: SentBackCall[] = [];
  if (opts?.answers) {
    await releaseChangeOnResume(threadId, getCheckpointRelease);
    const resumed = await buildElicitationResume(agent, threadId, opts.answers);
    if (!resumed.ok) throw new ResumeRefusedError(resumed.error);
    inputs = resumed.command;
    outcomes = resumed.outcomes;
  } else if (opts?.decisions) {
    const release = await releaseChangeForApproval(threadId, getCheckpointRelease);
    if (!release.ok) throw new ResumeRefusedError(release.error);
    const resumed = await buildResumeCommand(agent, threadId, opts.decisions, release.change);
    if (!resumed.ok) throw new ResumeRefusedError(resumed.error);
    sentBack = resumed.sentBack;
    // Nothing is granted on a step that goes back: the card that replaces it offers it again.
    const always = resumed.outdated ? [] : [...new Set(opts.alwaysAllow ?? [])];
    const refusal = alwaysAllowChatRefusal(always, resumed.approved);
    if (refusal) throw new ResumeRefusedError(`${refusal} Nothing was resumed.`);
    if (params.actor) {
      await logApprovalDecisions(resumed.decided, { threadId }, params.actor, always);
    }
    if (always.length > 0) {
      const added = await addChatGrants(always);
      if (!added.ok) throw new ResumeRefusedError(`${added.error} Nothing was resumed.`);
    }
    inputs = resumed.command;
  } else {
    const replaced = await callsAwaitingApproval(threadId);
    inputs = {
      messages: [
        new HumanMessage({
          content: await buildMessageContent(userText, opts),
          ...(replaced.length > 0 && { additional_kwargs: { [REPLACED_CALLS_KEY]: replaced } }),
        }),
      ],
    };
  }
  // This run supersedes the last failure; a refused resume above leaves it in place.
  await threadRepo.clearRunError(threadId);

  const config = {
    version: "v3" as const,
    // The owner's answers per call, read by elicitationNoteMiddleware when the result comes back.
    configurable: { thread_id: threadId, [ELICITATION_OUTCOMES_KEY]: outcomes },
    signal,
    ...(tracingEnabled() ? { callbacks: [new GenAiTracer()] } : {}),
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const run = (await agent.streamEvents(inputs as any, config)) as unknown as AgentRun;
  const readElicitations = () => pendingElicitationsOf(agent, threadId);
  return withTimeLimit(
    streamMessages(run, { readElicitations, sentBack, model: modelSettings }),
    signal,
  );
}

/** Passes the run through; an abort by the time limit fails as one, whatever the graph threw. */
async function* withTimeLimit(
  stream: AsyncIterable<MessageResponse>,
  signal: AbortSignal,
): AsyncGenerator<MessageResponse, void, unknown> {
  try {
    yield* stream;
  } catch (error) {
    if (signal.aborted) throw new RunTimedOutError(CHAT_RUN_TIMEOUT_MS / 60_000);
    throw error;
  }
}

/**
 * The calls a new message replaces: every call of the step paused at the approval gate. The gate
 * pauses before any tool of the step starts, so none of them ran, the ungated ones included.
 */
async function callsAwaitingApproval(threadId: string): Promise<string[]> {
  const interrupts = await getPendingInterrupts(threadId);
  if (interrupts.length === 0) return [];
  const history = await getHistory(threadId);
  const batch = readPendingBatch({ tasks: [{ interrupts }], values: { messages: history } });
  if (batch.actionRequests.length === 0) return [];
  const step = history.findLast((m) => AIMessage.isInstance(m)) as AIMessage | undefined;
  return (step?.tool_calls ?? []).flatMap((c) => (c.id ? [c.id] : []));
}

/** Combine user text with any processed attachments into a message content payload. */
async function buildMessageContent(
  userText: string,
  opts?: MessageOptions,
): Promise<string | Array<{ type: string; text?: string; image_url?: { url: string } }>> {
  // Today's date rides on the message, never in the system prompt (messageContext.ts).
  const text = withCurrentDate(userText, { at: new Date(), ...(await ownerTimezone()) });
  if (opts?.attachments && opts.attachments.length > 0) {
    const attachmentContents = await processAttachmentsForAI(opts.attachments);
    return [{ type: "text", text }, ...attachmentContents];
  }
  return text;
}

/**
 * Saves why a run failed on its thread, so a reload still explains the unanswered message, and
 * returns the owner-facing description the stream sends live.
 */
export async function recordRunError(threadId: string, error: unknown): Promise<RunError> {
  console.error(`[agent] run failed on thread ${threadId}:`, error);
  let keyEnvVar: string | undefined;
  let chat = false;
  try {
    chat = (await threadRepo.getById(threadId))?.kind === "chat";
    const settings = await readThreadModelSettings(threadId);
    if (settings) keyEnvVar = getProviderDef(settings.provider).apiKeyEnvVar;
  } catch {
    // The settings read can fail for the same reason the run did; the message still helps.
  }
  const described = describeRunError(error, { keyEnvVar, chat });
  try {
    await threadRepo.setRunError(threadId, described);
  } catch (e) {
    console.error("[agent] could not save the run error:", e);
  }
  return described;
}

/** Fetch prior messages for a thread; a failed read is logged and reads as empty. */
export async function fetchThreadHistory(threadId: string): Promise<MessageResponse[]> {
  try {
    return await loadThreadHistory(threadId);
  } catch (e) {
    console.error("fetchThreadHistory error", e);
    return [];
  }
}

/**
 * A chat's messages and whether a run is working on it now, for the chat screen. Throws when the
 * history can't be read: the screen refreshes itself, and an empty list would blank it.
 */
export async function fetchChatState(
  threadId: string,
): Promise<{ messages: MessageResponse[]; running: boolean }> {
  // Read first: a run ending in between is reported as running once more, never as finished
  // beside a history that misses its end.
  const running = isThreadRunning(threadId);
  return { messages: await loadThreadHistory(threadId, { running }), running };
}

/** `running`: what the last checkpoint waits on is already being answered, so it isn't shown. */
async function loadThreadHistory(
  threadId: string,
  opts: { running?: boolean } = {},
): Promise<MessageResponse[]> {
  const thread = await threadRepo.getById(threadId);
  if (!thread) return [];
  const [history, interrupts] = await Promise.all([
    getHistory(threadId),
    opts.running ? [] : getPendingInterrupts(threadId),
  ]);
  const batch = readPendingBatch({ tasks: [{ interrupts }], values: { messages: history } });
  const pendingIds = batch.actionRequests.length > 0 ? batch.pausedCalls.map((c) => c.id) : [];
  const asked = readPendingElicitations(interrupts as RawInterrupt[], history);
  const questions = readPendingQuestions(interrupts as RawInterrupt[]);
  // A pause from another release says so on its approval card; an unrecorded one says nothing.
  const releaseChange =
    pendingIds.length > 0 ? releaseChangeOf(await getCheckpointRelease(threadId)) : null;
  const messages = markPendingCalls(projectHistory(history), pendingIds, releaseChange);
  if (asked.length > 0 || questions.length > 0) {
    const first = asked[0]?.interruptId ?? questions[0].interruptId;
    messages.push({
      type: "ai",
      data: {
        id: `elicit-${first}`,
        content: "",
        ...(asked.length > 0 ? { pendingElicitations: asked } : {}),
        ...(questions.length > 0 ? { pendingQuestions: questions } : {}),
      },
    });
  }
  // Cleared when the next run starts, so a saved failure is always about the end of the thread.
  const runError = await threadRepo.getRunError(threadId);
  return runError ? [...messages, runErrorMessage(runError)] : messages;
}
