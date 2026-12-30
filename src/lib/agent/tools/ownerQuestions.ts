import { tool } from "@langchain/core/tools";
import { interrupt } from "@langchain/langgraph";
import { z } from "zod";
import {
  answerSchemaFor,
  MAX_OPTIONS,
  MIN_OPTIONS,
  questionProblem,
  toOwnerQuestion,
  type OwnerAnswer,
} from "@/lib/questions/ownerQuestion";

/**
 * `ask_owner`: the agent pauses on a question until the owner answers it in the app. Offered in
 * chat and to task runs (`askOwner` in AgentConfigOptions). Not gated: asking changes nothing, and
 * an answer is not an approval. See docs/ARCHITECTURE.md#questions-from-cameron.
 */

const DECLINED =
  "The owner declined to answer. Continue without it if you can; otherwise stop and say what " +
  "is missing.";

export const askOwner = tool(
  async (input, config) => {
    // A correctable payload, not a schema throw, so the agent can fix the question and ask again.
    const problem = questionProblem(input);
    if (problem) {
      return JSON.stringify({
        ok: false,
        error: "invalid_question",
        message: `The question was not asked: ${problem}.`,
      });
    }

    const question = toOwnerQuestion(input, config?.toolCall?.id);
    // Pauses the run; on resume, returns the owner's answer, parsed by the same schema the
    // server checked it with.
    const answer = interrupt(question, {
      responseSchema: answerSchemaFor(question),
    }) as OwnerAnswer;

    // The question rides along so the transcript's record reads on its own.
    const asked = { question: question.question };
    if (answer.action === "decline") {
      return JSON.stringify({
        ok: true,
        answered: false,
        declined: true,
        ...asked,
        message: DECLINED,
      });
    }
    const given = "choice" in answer ? { choice: answer.choice } : { text: answer.text };
    return JSON.stringify({ ok: true, answered: true, ...asked, ...given });
  },
  {
    name: "ask_owner",
    description:
      "Ask the owner a question and wait for their answer. Use it only when you can't continue " +
      "correctly without something only they know: a preference, a choice between real " +
      "alternatives, what they mean by something. Don't ask what you've already " +
      "been told, or what `recall`, `get_config` or another tool can answer.\n\n" +
      `Give ${MIN_OPTIONS}–${MAX_OPTIONS} likely answers in \`options\`, most likely first; the ` +
      "owner can also write their own or decline. Ask every question you need in the same step, " +
      "so they answer them together.\n\n" +
      "An answer is not an approval: a change still asks on its own. If they decline, continue " +
      "without it if you can; otherwise stop and say what is missing.",
    schema: z.object({
      question: z.string().describe("The question, in one or two sentences"),
      why: z.string().optional().describe("What you can't do without the answer"),
      options: z
        .array(
          z.object({
            label: z.string().describe("A short answer the owner can pick"),
            detail: z.string().optional().describe("One line on what this answer means"),
          }),
        )
        .describe(`${MIN_OPTIONS}–${MAX_OPTIONS} likely answers, most likely first`),
      allowOwnAnswer: z
        .boolean()
        .optional()
        .describe("Whether the owner may write their own answer. Default true"),
    }),
  },
);

/** Registered in chat and for task runs, never for email runs (agent/index.ts). */
export const ownerQuestionTools = [askOwner];
