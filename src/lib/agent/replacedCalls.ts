/**
 * What was waiting on the owner when they sent a message instead: calls waiting for approval, which
 * never ran, and `ask_owner` questions. Neither can be answered any more. Their ids ride on that
 * message, saved with it, because afterwards nothing else tells them apart from a call that was cut
 * off partway. Zero imports.
 */
export const REPLACED_CALLS_KEY = "replacedCallIds";
/** Only the question's own call: the others of its step have run. */
export const REPLACED_QUESTIONS_KEY = "replacedQuestionIds";

const idsAt = (kwargs: unknown, key: string): string[] => {
  const ids = (kwargs as Record<string, unknown> | undefined)?.[key];
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
};

export const replacedCallsOf = (kwargs: unknown) => idsAt(kwargs, REPLACED_CALLS_KEY);
export const replacedQuestionsOf = (kwargs: unknown) => idsAt(kwargs, REPLACED_QUESTIONS_KEY);

/** What the model reads as the result of a call that waited for approval. */
export const REPLACED_PAYLOAD = {
  ok: false,
  error: "not_run",
  message:
    "This call did not run: it was waiting for the user's approval and they sent a message " +
    "instead. Nothing happened. Request it again only if their message still calls for it.",
};

/** What the model reads as the result of a question that was waiting. */
export const REPLACED_QUESTION_PAYLOAD = {
  ok: false,
  error: "not_answered",
  message:
    "The owner didn't answer this question; they sent the message below instead. Go by that " +
    "message, and ask again only if you still need the answer.",
};
