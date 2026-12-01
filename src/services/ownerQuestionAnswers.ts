import { Command } from "@langchain/langgraph";
import {
  answerProblem,
  isOwnerQuestion,
  type OwnerAnswer,
  type PendingQuestion,
  type QuestionAnswers,
} from "@/lib/questions/ownerQuestion";
import type { RawInterrupt } from "./elicitationAnswers";

/**
 * Reads the `ask_owner` questions a thread is paused on and checks the owner's answers before the
 * resume. Pure, like elicitationAnswers.ts: every doubt is a refusal, an answer is never defaulted.
 */

export function readPendingQuestions(interrupts: RawInterrupt[]): PendingQuestion[] {
  return interrupts
    .filter((i): i is { id: string; value: unknown } => !!i.id && isOwnerQuestion(i.value))
    .map(({ id, value }) => {
      const question = value as PendingQuestion["question"];
      return {
        interruptId: id,
        ...(question.toolCallId ? { toolCallId: question.toolCallId } : {}),
        question,
      };
    });
}

export type ResolvedQuestionAnswers =
  | { ok: true; resume: Record<string, OwnerAnswer> }
  | { ok: false; error: string };

export function resolveQuestionAnswers(input: {
  pending: PendingQuestion[];
  answers: QuestionAnswers;
}): ResolvedQuestionAnswers {
  const { pending, answers } = input;
  if (pending.length === 0) return { ok: false, error: "No question is waiting in this thread." };

  const pendingIds = new Set(pending.map((p) => p.interruptId));
  const unknown = Object.keys(answers).filter((id) => !pendingIds.has(id));
  if (unknown.length > 0) {
    return {
      ok: false,
      error: `Answer for a question that is not waiting: ${unknown.join(", ")}.`,
    };
  }
  const missing = pending.filter((p) => !Object.hasOwn(answers, p.interruptId));
  if (missing.length > 0) {
    return {
      ok: false,
      error: `Every waiting question needs an answer; missing: ${missing.map((p) => p.interruptId).join(", ")}.`,
    };
  }

  const resume: Record<string, OwnerAnswer> = {};
  for (const p of pending) {
    const problem = answerProblem(p.question, answers[p.interruptId]);
    if (problem) {
      return {
        ok: false,
        error: `The answer to "${p.question.question}" was not sent: ${problem}.`,
      };
    }
    resume[p.interruptId] = answers[p.interruptId];
  }
  return { ok: true, resume };
}

/**
 * One resume for every interrupt a run is paused on, by id. Built here, not by the caller, for
 * the same ESM/CJS reason as `toResumeCommand`.
 */
export function toAnswersResume(resume: Record<string, unknown>) {
  return new Command({ resume });
}
