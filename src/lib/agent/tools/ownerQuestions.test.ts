import { describe, expect, it } from "vitest";
import {
  Annotation,
  Command,
  END,
  MemorySaver,
  START,
  StateGraph,
  type LangGraphRunnableConfig,
} from "@langchain/langgraph";
import { askOwner } from "./ownerQuestions";
import { callTool } from "./testing";

const ASK = {
  question: "Which account pays online invoices?",
  why: "The invoices don't say.",
  options: [{ label: "CREDIT" }, { label: "CHECKING" }],
};

/** One node that calls the tool as the agent's tool node would: with a tool call. */
function graphFor(args: Record<string, unknown>) {
  const State = Annotation.Root({ result: Annotation<string> });
  return new StateGraph(State)
    .addNode("ask", async (_state, config: LangGraphRunnableConfig) => {
      const message = (await askOwner.invoke(
        { name: "ask_owner", args, id: "call-1", type: "tool_call" } as never,
        config,
      )) as { content: string };
      return { result: message.content };
    })
    .addEdge(START, "ask")
    .addEdge("ask", END)
    .compile({ checkpointer: new MemorySaver() });
}

async function pausedOn(args: Record<string, unknown>) {
  const graph = graphFor(args);
  const config = { configurable: { thread_id: crypto.randomUUID() } };
  await graph.invoke({}, config);
  const state = await graph.getState(config);
  const interrupt = state.tasks.flatMap((t) => t.interrupts)[0];
  return { graph, config, interrupt };
}

describe("ask_owner", () => {
  it("refuses a malformed question with a correctable payload, without pausing", async () => {
    const result = await callTool(askOwner, { ...ASK, options: [{ label: "CREDIT" }] });
    expect(result).toMatchObject({ ok: false, error: "invalid_question" });
    expect(result.message).toMatch(/2 to 4 options/);
  });

  it("pauses on an owner_question carrying its call id and the answer schema", async () => {
    const { interrupt } = await pausedOn(ASK);
    expect(interrupt.value).toEqual({
      type: "owner_question",
      kind: "choice",
      toolCallId: "call-1",
      question: ASK.question,
      why: ASK.why,
      options: ASK.options,
      allowOwnAnswer: true,
    });
    expect(interrupt.response_schema).toBeDefined();
  });

  it("returns the chosen option, or the owner's own words", async () => {
    let paused = await pausedOn(ASK);
    let done = await paused.graph.invoke(
      new Command({ resume: { [paused.interrupt.id!]: { action: "answer", choice: "CREDIT" } } }),
      paused.config,
    );
    expect(JSON.parse(done.result)).toEqual({
      ok: true,
      answered: true,
      question: ASK.question,
      choice: "CREDIT",
    });

    paused = await pausedOn(ASK);
    done = await paused.graph.invoke(
      new Command({ resume: { [paused.interrupt.id!]: { action: "answer", text: " Split " } } }),
      paused.config,
    );
    expect(JSON.parse(done.result)).toEqual({
      ok: true,
      answered: true,
      question: ASK.question,
      text: "Split",
    });
  });

  it("tells the agent the owner declined", async () => {
    const paused = await pausedOn(ASK);
    const done = await paused.graph.invoke(
      new Command({ resume: { [paused.interrupt.id!]: { action: "decline" } } }),
      paused.config,
    );
    expect(JSON.parse(done.result)).toMatchObject({ ok: true, answered: false, declined: true });
  });

  /** Why the server checks first: inside the run, a bad answer throws and loses the pause. */
  it("throws on an answer outside its options", async () => {
    const paused = await pausedOn(ASK);
    await expect(
      paused.graph.invoke(
        new Command({
          resume: { [paused.interrupt.id!]: { action: "answer", choice: "SAVINGS" } },
        }),
        paused.config,
      ),
    ).rejects.toMatchObject({ name: expect.stringMatching(/ZodError$/) });
  });
});
