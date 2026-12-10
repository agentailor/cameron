import { ensureAgent } from "@/lib/agent";
import { decisionOf } from "@/lib/agent/denyReason";
import { addChatGrants, alwaysAllowChatRefusal, chatGrantedTools } from "@/lib/chat/chatGrants";
import { ensureThread } from "@/lib/thread";
import type { MessageOptions, MessageResponse } from "@/types/message";
import * as threadRepo from "@/lib/repositories/threadRepository";
import { getCheckpointRelease, getHistory, getPendingInterrupts } from "@/lib/agent/memory";
import { releaseChangeOnResume, releaseChangeOf } from "@/lib/agent/release";
import { HumanMessage } from "@langchain/core/messages";
import { readPendingBatch } from "./approvalDecisions";
import { readPendingElicitations, type RawInterrupt } from "./elicitationAnswers";
import { readPendingQuestions } from "./ownerQuestionAnswers";
import type { ElicitationAction } from "@/lib/mcp/elicitation";
import { buildElicitationResume, buildResumeCommand, pendingElicitationsOf } from "./resumeInputs";
import { ELICITATION_OUTCOMES_KEY } from "@/lib/agent/elicitationNotes";
import { processAttachmentsForAI } from "@/lib/storage/content";
import { withCurrentDate } from "@/lib/agent/messageContext";
import { ownerTimezone } from "@/lib/config/timezone";
import { streamMessages, type AgentRun } from "./messageStream";
import { markPendingCalls, projectHistory } from "./historyProjection";
import { GenAiTracer } from "@/lib/tracing/genAiTracer";
import { tracingEnabled } from "@/lib/tracing/config";
import { describeRunError, runErrorMessage, type RunError } from "@/lib/agent/runErrors";
import { readModelSettings } from "@/lib/agent/modelSettings";
import { getProviderDef } from "@/lib/config/modelSettings";
import { logApprovalDecisions, type ApprovalActor } from "@/lib/security/approvalLog";

/** Stream a turn (or resume a paused one) as MessageResponse chunks for the SSE route. */
export async function streamResponse(params: {
  threadId: string;
  userText: string;
  opts?: MessageOptions;
  /** Who resumed the gate, for the security log. */
  actor?: ApprovalActor;
}) {
  const { threadId, userText, opts } = params;
  await ensureThread(threadId, userText);
  // A new turn supersedes the last failure.
  await threadRepo.clearRunError(threadId);

  // No approval-bypass is threaded through from the request. The gate is Cameron's first rule,
  // so it is not something a client can turn off — `bypassApprovalForEval` exists only for the
  // eval harness, which calls the agent factory directly. Chat's grants are the owner's stored
  // ones, read here and never taken from the request. A request may only ask to ADD one for a
  // call it approves ("always allow", checked below, applied from the next message): the gate
  // must see the same grants on the resume as when it paused, or its batch would misalign.
  // A task run's thread is resumed from its run page (lib/tasks/resumeRun.ts), and the stream
  // route refuses it.
  const granted = await chatGrantedTools();
  const agent = await ensureAgent({
    model: opts?.model,
    provider: opts?.provider,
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
  if (opts?.answers) {
    await releaseChangeOnResume(threadId, getCheckpointRelease);
    const resumed = await buildElicitationResume(agent, threadId, opts.answers);
    if (!resumed.ok) throw new Error(resumed.error);
    inputs = resumed.command;
    outcomes = resumed.outcomes;
  } else if (opts?.decisions) {
    await releaseChangeOnResume(threadId, getCheckpointRelease);
    const resumed = await buildResumeCommand(agent, threadId, opts.decisions);
    if (!resumed.ok) throw new Error(resumed.error);
    const always = [...new Set(opts.alwaysAllow ?? [])];
    const refusal = alwaysAllowChatRefusal(always, resumed.approved);
    if (refusal) throw new Error(`${refusal} Nothing was resumed.`);
    if (params.actor) {
      await logApprovalDecisions(resumed.decided, { threadId }, params.actor, always);
    }
    if (always.length > 0) {
      const added = await addChatGrants(always);
      if (!added.ok) throw new Error(`${added.error} Nothing was resumed.`);
    }
    inputs = resumed.command;
  } else {
    inputs = {
      messages: [new HumanMessage({ content: await buildMessageContent(userText, opts) })],
    };
  }

  const config = {
    version: "v3" as const,
    // The owner's answers per call, read by elicitationNoteMiddleware when the result comes back.
    configurable: { thread_id: threadId, [ELICITATION_OUTCOMES_KEY]: outcomes },
    ...(tracingEnabled() ? { callbacks: [new GenAiTracer()] } : {}),
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const run = (await agent.streamEvents(inputs as any, config)) as unknown as AgentRun;
  const readElicitations = () => pendingElicitationsOf(agent, threadId);
  return streamMessages(run, { readElicitations });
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
  try {
    const settings = await readModelSettings();
    if (settings) keyEnvVar = getProviderDef(settings.provider).apiKeyEnvVar;
  } catch {
    // The settings read can fail for the same reason the run did; the message still helps.
  }
  const described = describeRunError(error, { keyEnvVar });
  try {
    await threadRepo.setRunError(threadId, described);
  } catch (e) {
    console.error("[agent] could not save the run error:", e);
  }
  return described;
}

/** Fetch prior messages for a thread from the LangGraph checkpoint/memory system. */
export async function fetchThreadHistory(threadId: string): Promise<MessageResponse[]> {
  const thread = await threadRepo.getById(threadId);
  if (!thread) return [];
  try {
    const [history, interrupts] = await Promise.all([
      getHistory(threadId),
      getPendingInterrupts(threadId),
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
  } catch (e) {
    console.error("fetchThreadHistory error", e);
    return [];
  }
}
