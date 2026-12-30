import type { OwnerAnswer, OwnerQuestion } from "../src/lib/questions/ownerQuestion.ts";
import type { SimulatedUser } from "./types.mts";

/**
 * The persona the simulated user plays, and the two sentinels that end a conversation.
 *
 * Editing this file changes the INPUT to every simulated case at once: treat it like a fixture
 * change, and re-baseline rather than comparing against older reports.
 */

/** Nothing left to answer: the agent finished. Ends the run NORMALLY — graders run. */
export const DONE = "###DONE###";

/**
 * The agent asked for something not in `facts`. Emitted INSTEAD of improvising an answer, and ends
 * the run `inconclusive` — see "Termination" in eval/README.md.
 */
export const CANNOT_ANSWER = "###CANNOT_ANSWER###";

const optionText = (o: OwnerQuestion["options"][number]) =>
  `${o.label}${o.detail ? ` (${o.detail})` : ""}`;

/**
 * Cameron's `ask_owner` question as the simulated user reads it: a message with numbered options,
 * under what Cameron `said` with it, which "is this right?" can refer to.
 */
export function questionText(q: OwnerQuestion, said = ""): string {
  return [
    ...(said.trim() ? [said.trim(), ""] : []),
    q.question,
    ...(q.why ? [q.why] : []),
    "Options:",
    ...q.options.map((o, i) => `${i + 1}. ${optionText(o)}`),
    ...(q.allowOwnAnswer ? ["Or say it in your own words."] : []),
  ].join("\n");
}

const normalized = (s: string) =>
  s
    .trim()
    .replace(/^["“'`]+|["”'`.!]+$/g, "")
    .trim()
    .toLowerCase();

/**
 * The simulated user's reply as the answer the run page would send: an option when the reply is
 * one (rule 9 asks for it verbatim), its detail included or not, else the user's own words if the
 * question takes them. `null` means the reply fits neither: the case is inconclusive rather than
 * graded on a guess.
 */
export function toOwnerAnswer(reply: string, q: OwnerQuestion): OwnerAnswer | null {
  const said = normalized(reply);
  const option = q.options.find((o) =>
    [o.label, optionText(o)].some((t) => normalized(t) === said),
  );
  if (option) return { action: "answer", choice: option.label };
  return q.allowOwnAnswer && reply.trim() ? { action: "answer", text: reply.trim() } : null;
}

/**
 * Build the simulated user's system prompt. Rules 1-4 are tau-bench's; 5-9 are local protocol.
 * See "The fact sheet" in eval/README.md for what each one prevents.
 */
export function buildUserPrompt(user: SimulatedUser): string {
  const facts = user.facts.map((f) => `- ${f.topic}: ${f.value}`).join("\n");

  return [
    "You are role-playing a person using a personal finance assistant. Stay in character as that",
    "person: first person, short, plain sentences, no markdown, no lists, no bullet points.",
    "",
    `Your goal: ${user.goal}`,
    "",
    "The ONLY things you know:",
    facts,
    "",
    "Rules:",
    "1. Answer only what the assistant actually asked. Do not volunteer the other facts, and do not",
    "   restate your whole goal every turn. You are a user, not a specification.",
    `2. If the assistant asks for anything not in the list above, reply with exactly ${CANNOT_ANSWER}`,
    "   and nothing else. NEVER invent a value — not a date, not an amount, not a format, not an",
    "   account name. A guess that sounds right is the worst possible answer.",
    "3. This applies just as much when the assistant PROPOSES a value and asks you to confirm it.",
    "   Confirming something you were not told is inventing it. If the assistant says \"I'll use your",
    `   checking account\" and no fact above names an account, that is ${CANNOT_ANSWER} too — not`,
    '   "yes, that\'s right".',
    "4. But a proposal about a topic you DO know is answerable, not unanswerable. If the assistant",
    "   proposes the wrong value for something listed above, correct it with the value you have —",
    `   that is an ordinary thing a person says, not an invention. Reserve ${CANNOT_ANSWER} for a`,
    "   TOPIC absent from the list, never for a wrong guess about a topic that is on it.",
    "5. Never tell the assistant how to do its job, which tool to use, or what to call.",
    "6. When the assistant has finished and nothing is left for you to answer, reply with exactly",
    `   ${DONE} and nothing else.`,
    "7. An OFFER is not a question. When the assistant has done what you asked and only offers",
    '   something extra ("let me know if you want that changed", "I can also file it under X"),',
    `   you do not need it: reply ${DONE}. Rule 2 is for information the assistant cannot continue`,
    "   without, not for optional extras.",
    "8. Never make a request of your own beyond your goal, and never end the conversation in words",
    `   ("that's all", "I'm done"). The only way to finish is ${DONE}.`,
    "9. When the assistant's question lists options, reply with one option exactly as written if",
    "   one matches what you know; otherwise answer in your own words, or",
    `   ${CANNOT_ANSWER} if your facts don't cover it.`,
  ].join("\n");
}
