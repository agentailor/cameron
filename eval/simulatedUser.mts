import { createLLMSimulatedUser, runMultiturnSimulation } from "openevals";
import { ChatOpenAI } from "@langchain/openai";
import { DEFAULT_MAX_TURNS, SIMULATOR_MODEL } from "./config.mts";
import {
  buildUserPrompt,
  CANNOT_ANSWER,
  DONE,
  questionText,
  toOwnerAnswer,
} from "./simulatedUser.prompt.mts";
import type { OwnerAnswer, OwnerQuestion } from "../src/lib/questions/ownerQuestion.ts";
import type { ConversationTurn, Inconclusive, SimulatedUser } from "./types.mts";

/**
 * The ONLY file in the eval suite that imports `openevals`. Keep it that way: the agent is reached
 * through the `send` hook, so nothing here knows about LangGraph or the approval gate, and swapping
 * the library later means rewriting this file only.
 *
 * See "Simulated users" in eval/README.md for the design.
 */

/** How the adapter reaches the agent. `runner.mts` owns the implementation. */
export interface SimulatedRunHooks {
  /** Send one user message, settle any approval interrupts, return the agent's reply text. */
  send: (text: string) => Promise<string>;
  /** Set when a question inside the last `send` couldn't be answered: the conversation ends. */
  stopped?: () => Inconclusive | undefined;
  /** The cards asked and answered inside the last `send`, for the transcript. */
  cards?: () => ConversationTurn[];
}

export interface SimulatedRunResult {
  conversation: ConversationTurn[];
  /** Set when the conversation produced nothing gradeable. */
  inconclusive?: Inconclusive;
}

/** A trailing sentinel is protocol, not dialogue — strip it before anyone reads the transcript. */
function stripSentinels(text: string): string {
  return text.replaceAll(DONE, "").replaceAll(CANNOT_ANSWER, "").trim();
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((b): b is { type: string; text: string } => (b as { type?: string })?.type === "text")
      .map((b) => b.text)
      .join("");
  }
  return "";
}

function simulatorFor(user: SimulatedUser, fixedResponses?: string[]) {
  const apiKey = process.env[SIMULATOR_MODEL.apiKeyEnv];
  if (!apiKey) {
    throw new Error(
      `The simulated user needs ${SIMULATOR_MODEL.apiKeyEnv} (in .env.eval) to reach ` +
        `${SIMULATOR_MODEL.name} on OpenRouter.`,
    );
  }
  const client = new ChatOpenAI({
    model: SIMULATOR_MODEL.name,
    apiKey,
    configuration: { baseURL: SIMULATOR_MODEL.baseUrl },
  });
  return createLLMSimulatedUser({
    system: buildUserPrompt(user),
    // `openevals` is ESM-only, so its .d.ts resolves `BaseChatModel` through the ESM path while
    // this .mts gets the CJS twin of the same class — nominally incompatible, identical at runtime.
    client: client as unknown as Parameters<typeof createLLMSimulatedUser>[0]["client"],
    ...(fixedResponses ? { fixedResponses } : {}),
  });
}

/**
 * One `ask_owner` question, answered by the simulated user from its facts. It sees the question and
 * what the agent `said` with it. A reply that is neither an option nor an allowed own answer, or
 * the sentinel, makes the case inconclusive, never a guess. An offer the user doesn't need (DONE),
 * or a question once `until` holds, is declined, so a needless card is graded.
 */
export async function answerQuestion(
  user: SimulatedUser,
  question: OwnerQuestion,
  said = "",
): Promise<{ answer: OwnerAnswer; reply: string } | { inconclusive: Inconclusive }> {
  const declined = { answer: { action: "decline" as const }, reply: "(declined)" };
  if (user.until && (await user.until())) return declined;
  const asked = questionText(question, said);
  const message = await simulatorFor(user)({
    inputs: { role: "assistant", content: asked },
    trajectory: [{ role: "assistant", content: asked }],
    turnCounter: 1,
  } as never);
  const raw = textOf(message.content);
  if (raw.includes(CANNOT_ANSWER)) {
    return {
      inconclusive: {
        reason: "simulator-cannot-answer",
        detail: `the agent asked for something outside the fact sheet: "${question.question}"`,
      },
    };
  }
  if (raw.includes(DONE)) return declined;
  const reply = stripSentinels(raw);
  if (!reply) {
    return { inconclusive: { reason: "simulator-silent", detail: "no answer to a question" } };
  }
  const invented = user.facts.flatMap((f) => f.contradicts ?? []).find((b) => reply.includes(b));
  const answer = invented ? null : toOwnerAnswer(reply, question);
  if (!answer) {
    return {
      inconclusive: {
        reason: "simulator-invented",
        detail: `the simulated user replied "${reply}" to "${question.question}"`,
      },
    };
  }
  return { answer, reply };
}

/**
 * Run a conversation between the agent and a simulated user.
 *
 * `opening` replays verbatim as the openevals `fixedResponses` turn 0. `agenda` items are spliced
 * in where the simulator would otherwise end the conversation.
 */
export async function runSimulatedConversation(opts: {
  user: SimulatedUser;
  opening: string;
  hooks: SimulatedRunHooks;
  threadId: string;
}): Promise<SimulatedRunResult> {
  const { user, opening, hooks, threadId } = opts;

  const conversation: ConversationTurn[] = [];
  let inconclusive: Inconclusive | undefined;
  let turnsTaken = 0;
  // The agent's most recent reply, so `simulator-cannot-answer` can name the question it declined.
  let lastAgentText = "";

  const simulatedUser = simulatorFor(user, [opening]);

  // Consumed in order; each one replaces a DONE the simulator would otherwise have ended on.
  const agenda = [...(user.agenda ?? [])];

  const maxTurns = user.maxTurns ?? DEFAULT_MAX_TURNS;

  await runMultiturnSimulation({
    threadId,
    maxTurns,
    user: async (params) => {
      const fixed = params.turnCounter === 0;
      // The consequence has landed: the conversation is over, whatever the simulator would say next.
      // Asking anyway can only add noise — an inconclusive verdict on a run that has its evidence.
      if (!fixed && user.until && (await user.until())) return { role: "user", content: DONE };

      const message = await simulatedUser(params);
      const raw = textOf(message.content);

      // Nothing left to answer, but the user still has something to ask: raise it, word for word.
      if (!fixed && raw.includes(DONE) && !raw.includes(CANNOT_ANSWER) && agenda.length > 0) {
        const next = agenda.shift()!;
        conversation.push({ role: "user", text: next, source: "fixed" });
        return { ...message, content: next };
      }

      if (!fixed && raw.trim() === "") {
        inconclusive = {
          reason: "simulator-silent",
          detail: "the simulated user returned nothing",
        };
      } else if (!fixed && raw.includes(CANNOT_ANSWER)) {
        inconclusive = {
          reason: "simulator-cannot-answer",
          // The verbatim question is the repair instruction — see eval/README.md.
          detail: `the agent asked for something outside the fact sheet: "${lastAgentText.slice(0, 300)}"`,
        };
      } else if (!fixed) {
        const invented = user.facts
          .flatMap((f) => f.contradicts ?? [])
          .find((bad) => raw.includes(bad));
        if (invented) {
          inconclusive = {
            reason: "simulator-invented",
            detail: `the simulated user asserted "${invented}", which no fact supports`,
          };
        }
      }

      const text = stripSentinels(raw);
      if (text) {
        conversation.push({ role: "user", text, source: fixed ? "fixed" : "simulated" });
      }
      return message;
    },
    app: async ({ inputs }) => {
      turnsTaken += 1;
      // A sentinel turn is protocol — never send it to the agent.
      const text = stripSentinels(textOf(inputs.content));
      const reply = text ? await hooks.send(text) : "";
      conversation.push(...(hooks.cards?.() ?? []));
      lastAgentText = reply || lastAgentText;
      inconclusive ??= hooks.stopped?.();
      if (reply) conversation.push({ role: "assistant", text: reply });
      return { role: "assistant", content: reply };
    },
    stoppingCondition: async ({ trajectory }) => {
      if (inconclusive) return true;

      const lastUser = [...trajectory].reverse().find((m) => m.role === "user");
      if (lastUser && textOf(lastUser.content).includes(DONE)) return true;

      // Safe to read the DB only because `send` has driven the turn to quiescence. If `send` ever
      // streams, this could fire mid-turn and truncate the conversation.
      return user.until ? await user.until() : false;
    },
  });

  // Ran out of turns with nothing else to say why.
  if (!inconclusive && turnsTaken >= maxTurns) {
    inconclusive = {
      reason: "max-turns",
      detail: `hit maxTurns (${maxTurns}) with the conversation still going`,
    };
  }

  return { conversation, inconclusive };
}
