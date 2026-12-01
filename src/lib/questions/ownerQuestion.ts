import { z } from "zod";

/**
 * Cameron's own question to the owner (`ask_owner`), held as an interrupt until they answer.
 * Imports only zod: the run page renders and checks answers with it. See docs/TASKS.md.
 */

export const OWNER_QUESTION = "owner_question";

export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 4;
export const MAX_QUESTION_CHARS = 500;
export const MAX_WHY_CHARS = 300;
export const MAX_LABEL_CHARS = 80;
export const MAX_DETAIL_CHARS = 200;
export const MAX_ANSWER_CHARS = 1000;

export interface QuestionOption {
  label: string;
  detail?: string;
}

/** What the agent asks with. */
export interface QuestionInput {
  question: string;
  why?: string;
  options: QuestionOption[];
  allowOwnAnswer?: boolean;
}

/** The interrupt's payload. `kind` leaves room for other shapes without a new interrupt type. */
export interface OwnerQuestion {
  type: typeof OWNER_QUESTION;
  kind: "choice";
  /** The `ask_owner` call that asked; the card renders on it. */
  toolCallId?: string;
  question: string;
  why?: string;
  options: QuestionOption[];
  allowOwnAnswer: boolean;
}

export type OwnerAnswer =
  | { action: "answer"; choice: string }
  | { action: "answer"; text: string }
  | { action: "decline" };

/** A question a run is paused on. */
export interface PendingQuestion {
  /** The interrupt the answer resumes. */
  interruptId: string;
  toolCallId?: string;
  question: OwnerQuestion;
}

/** What the run page sends: every pending question's answer, by interrupt id. */
export type QuestionAnswers = Record<string, OwnerAnswer>;

const tooLong = (what: string, max: number) => `${what} is longer than ${max} characters`;

/** Why a question can't be asked, or null. */
export function questionProblem(input: QuestionInput): string | null {
  const question = input.question.trim();
  if (!question) return "`question` is empty";
  if (question.length > MAX_QUESTION_CHARS) return tooLong("`question`", MAX_QUESTION_CHARS);
  if ((input.why ?? "").trim().length > MAX_WHY_CHARS) return tooLong("`why`", MAX_WHY_CHARS);

  const options = input.options ?? [];
  if (options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) {
    return `give ${MIN_OPTIONS} to ${MAX_OPTIONS} options; got ${options.length}`;
  }
  const seen = new Set<string>();
  for (const option of options) {
    const label = option.label.trim();
    if (!label) return "an option's `label` is empty";
    if (label.length > MAX_LABEL_CHARS) return tooLong(`option "${label}"`, MAX_LABEL_CHARS);
    if ((option.detail ?? "").trim().length > MAX_DETAIL_CHARS) {
      return tooLong(`the detail of option "${label}"`, MAX_DETAIL_CHARS);
    }
    if (seen.has(label.toLowerCase())) return `option "${label}" is given twice`;
    seen.add(label.toLowerCase());
  }
  return null;
}

/** The payload for a valid question, trimmed. */
export function toOwnerQuestion(input: QuestionInput, toolCallId?: string): OwnerQuestion {
  const why = input.why?.trim();
  return {
    type: OWNER_QUESTION,
    kind: "choice",
    ...(toolCallId ? { toolCallId } : {}),
    question: input.question.trim(),
    ...(why ? { why } : {}),
    options: input.options.map((o) => {
      const detail = o.detail?.trim();
      return { label: o.label.trim(), ...(detail ? { detail } : {}) };
    }),
    allowOwnAnswer: input.allowOwnAnswer ?? true,
  };
}

/**
 * The answers a question accepts. The ONE definition: LangGraph validates the resume with it
 * inside the tool, and the server checks with it before resuming, so the two can't disagree.
 */
export function answerSchemaFor(question: OwnerQuestion) {
  const labels = question.options.map((o) => o.label) as [string, ...string[]];
  const choice = z.strictObject({ action: z.literal("answer"), choice: z.enum(labels) });
  const decline = z.strictObject({ action: z.literal("decline") });
  if (!question.allowOwnAnswer) return z.union([choice, decline]);
  const text = z.strictObject({
    action: z.literal("answer"),
    text: z.string().trim().min(1).max(MAX_ANSWER_CHARS),
  });
  return z.union([choice, text, decline]);
}

/** Why an answer would be refused, or null. */
export function answerProblem(question: OwnerQuestion, answer: unknown): string | null {
  if (answerSchemaFor(question).safeParse(answer).success) return null;
  const a = answer as { action?: unknown; choice?: unknown; text?: unknown } | null;
  if (a?.action === "answer" && typeof a.text === "string" && !question.allowOwnAnswer) {
    return "this question takes one of its options, not an own answer";
  }
  if (a?.action === "answer" && typeof a.choice === "string") {
    return `"${a.choice}" is not one of the options`;
  }
  if (a?.action === "answer" && typeof a.text === "string") {
    return a.text.trim() ? tooLong("the answer", MAX_ANSWER_CHARS) : "the answer is empty";
  }
  return "send an option, your own answer, or decline";
}

export function isOwnerQuestion(value: unknown): value is OwnerQuestion {
  const v = value as Partial<OwnerQuestion> | null;
  return (
    !!v &&
    v.type === OWNER_QUESTION &&
    typeof v.question === "string" &&
    Array.isArray(v.options) &&
    typeof v.allowOwnAnswer === "boolean"
  );
}
