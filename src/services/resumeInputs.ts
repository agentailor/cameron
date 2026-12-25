import type { Command } from "@langchain/langgraph";
import { parseDecision, type DecisionInput } from "@/lib/agent/denyReason";
import { misfitsAcross } from "@/lib/agent/pausedCallCheck";
import type { ReleaseChange } from "@/lib/agent/release";
import { originalSchemaOf } from "@/lib/agent/util";
import type { DecidedCall } from "@/lib/security/approvalLog";
import type { ElicitationAction, ElicitationAnswers } from "@/lib/mcp/elicitation";
import type { QuestionAnswers } from "@/lib/questions/ownerQuestion";
import {
  readPendingQuestions,
  resolveQuestionAnswers,
  toAnswersResume,
} from "./ownerQuestionAnswers";
import { readPendingBatch, resolveDecisions, toResumeCommand } from "./approvalDecisions";
import type { SentBackCall } from "./messageStream";
import {
  readPendingElicitations,
  resolveElicitationAnswers,
  toElicitationResume,
  type RawInterrupt,
} from "./elicitationAnswers";

/**
 * The resume input for a paused thread, read from its checkpoint and refused on any mismatch.
 * Shared by the chat stream and a task run's server-owned resume, so both answer the gate the
 * same way. SERVER ONLY (reads the graph).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Agent = any;

const stateOf = (agent: Agent, threadId: string) =>
  agent.graph.getState({ configurable: { thread_id: threadId } });

/** The server questions a thread is paused on, from the graph's own state. */
export async function pendingElicitationsOf(agent: Agent, threadId: string) {
  const snapshot = await stateOf(agent, threadId);
  const interrupts: RawInterrupt[] = (snapshot.tasks ?? []).flatMap(
    (t: { interrupts?: RawInterrupt[] }) => t.interrupts ?? [],
  );
  return readPendingElicitations(interrupts, snapshot.values?.messages ?? []);
}

/**
 * Per-call decisions -> the HITL resume. No fallback: an unreadable checkpoint never resumes.
 * `releaseChange` is set when the pause is from another release: an approved call that no longer
 * fits its tool goes back to the agent instead of running.
 */
export async function buildResumeCommand(
  agent: Agent,
  threadId: string,
  decisions: Record<string, DecisionInput>,
  releaseChange: ReleaseChange | null = null,
): Promise<
  | {
      ok: true;
      command: Command;
      approved: string[];
      decided: DecidedCall[];
      /** An upgrade left a call out of date: grant nothing now, or its replacement runs unseen. */
      outdated: boolean;
      /** The approved calls that go back because of that, siblings included: none of them runs. */
      sentBack: SentBackCall[];
    }
  | { ok: false; error: string }
> {
  const snapshot = await stateOf(agent, threadId);
  const batch = readPendingBatch(snapshot);
  // The agent's own tools; a connected server's aren't registered on it.
  const tools = ((agent.options?.tools ?? []) as { name: string; schema?: unknown }[]).map((t) => ({
    name: t.name,
    schema: originalSchemaOf(t),
  }));
  const misfits = misfitsAcross(releaseChange, batch.pausedCalls, tools);
  for (const why of misfits.values()) console.warn(`[agent] thread ${threadId}: ${why}`);
  const resolved = resolveDecisions({ ...batch, decisions, misfits });
  if (!resolved.ok) return resolved;
  // Resolved, so every decision parses.
  const read = (id: string) =>
    parseDecision(decisions[id]) as { decision: "allow" | "deny"; reason?: string };
  // The tools the owner approved, held back or not: what "always allow" may name.
  const approved = batch.pausedCalls
    .filter((c) => read(c.id).decision === "allow")
    .map((c) => c.name);
  // Each paused call with the owner's own decision, for the security log (never the reason).
  const decided = batch.pausedCalls.map((c): DecidedCall => {
    const { decision, reason } = read(c.id);
    return { name: c.name, decision, ...(reason && { withReason: true }) };
  });
  // Only when nothing was denied: a denial sends the step back by itself.
  const anyDenied = decided.some((d) => d.decision === "deny");
  const sentBack =
    misfits.size > 0 && !anyDenied
      ? batch.pausedCalls.map((c, i) => ({
          id: c.id,
          name: c.name,
          message: (resolved.decisions[i] as { message?: string }).message ?? "",
        }))
      : [];
  return {
    ok: true,
    command: toResumeCommand(resolved.decisions),
    approved,
    decided,
    outdated: misfits.size > 0,
    sentBack,
  };
}

/**
 * The owner's answers to everything a run is paused on: a server's questions, Cameron's own
 * (`ask_owner`), or both from one step. One resume, by interrupt id; nothing resumes unless every
 * pending question of either kind is answered.
 */
export async function buildAnswersResume(
  agent: Agent,
  threadId: string,
  input: { answers?: ElicitationAnswers; questions?: QuestionAnswers },
): Promise<
  | { ok: true; command: Command; outcomes: Record<string, ElicitationAction> }
  | { ok: false; error: string }
> {
  const snapshot = await stateOf(agent, threadId);
  const interrupts: RawInterrupt[] = (snapshot.tasks ?? []).flatMap(
    (t: { interrupts?: RawInterrupt[] }) => t.interrupts ?? [],
  );
  const asked = readPendingElicitations(interrupts, snapshot.values?.messages ?? []);
  const questions = readPendingQuestions(interrupts);
  if (asked.length === 0 && questions.length === 0) {
    return { ok: false, error: "Nothing in this thread is waiting for an answer." };
  }

  const resume: Record<string, unknown> = {};
  let outcomes: Record<string, ElicitationAction> = {};
  if (asked.length > 0 || input.answers) {
    const resolved = resolveElicitationAnswers({ pending: asked, answers: input.answers ?? {} });
    if (!resolved.ok) return resolved;
    Object.assign(resume, resolved.resume);
    outcomes = resolved.outcomes;
  }
  if (questions.length > 0 || input.questions) {
    const resolved = resolveQuestionAnswers({ pending: questions, answers: input.questions ?? {} });
    if (!resolved.ok) return resolved;
    Object.assign(resume, resolved.resume);
  }
  return { ok: true, command: toAnswersResume(resume), outcomes };
}

/** The owner's answers to a server's questions -> the resume, plus each call's outcome. */
export async function buildElicitationResume(
  agent: Agent,
  threadId: string,
  answers: ElicitationAnswers,
) {
  const pending = await pendingElicitationsOf(agent, threadId);
  const resolved = resolveElicitationAnswers({ pending, answers });
  if (!resolved.ok) return resolved;
  return {
    ok: true as const,
    command: toElicitationResume(resolved.resume),
    outcomes: resolved.outcomes,
  };
}
