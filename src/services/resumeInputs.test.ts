import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AIMessage } from "@langchain/core/messages";
import { toOwnerQuestion } from "@/lib/questions/ownerQuestion";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { sanitizeTool } from "@/lib/agent/util";
import { buildAnswersResume, buildResumeCommand } from "./resumeInputs";

const question = toOwnerQuestion(
  { question: "Which account?", options: [{ label: "CREDIT" }, { label: "CHECKING" }] },
  "call-q",
);
const elicitation = {
  type: "mcp_elicitation",
  server: "mail",
  tool: "search",
  arguments: {},
  requests: { q: { message: "Which folder?", requestedSchema: { properties: {} } } },
};

/** An agent whose graph is paused on these interrupts, as `getState` reports them. */
const agentPausedOn = (interrupts: { id: string; value: unknown }[]) => ({
  graph: {
    getState: async () => ({
      tasks: interrupts.map((i) => ({ interrupts: [i] })),
      values: {
        messages: [
          new AIMessage({
            content: "",
            tool_calls: [
              { id: "call-q", name: "ask_owner", args: {} },
              { id: "call-m", name: "mail_search", args: {} },
            ],
          }),
        ],
      },
    }),
  },
});

describe("buildAnswersResume", () => {
  it("answers a server's question and Cameron's in one resume, by interrupt id", async () => {
    const agent = agentPausedOn([
      { id: "i-q", value: question },
      { id: "i-m", value: elicitation },
    ]);
    const built = await buildAnswersResume(agent, "t1", {
      answers: { "i-m": { q: { action: "decline" } } },
      questions: { "i-q": { action: "answer", choice: "CREDIT" } },
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.command.resume).toEqual({
      "i-m": { responses: { q: { action: "decline" } } },
      "i-q": { action: "answer", choice: "CREDIT" },
    });
    expect(built.outcomes).toEqual({ "call-m": "decline" });
  });

  it("refuses until every pending question of either kind is answered", async () => {
    const agent = agentPausedOn([
      { id: "i-q", value: question },
      { id: "i-m", value: elicitation },
    ]);
    const onlyQuestion = await buildAnswersResume(agent, "t1", {
      questions: { "i-q": { action: "decline" } },
    });
    expect(onlyQuestion.ok).toBe(false);
    const onlyServer = await buildAnswersResume(agent, "t1", {
      answers: { "i-m": { q: { action: "decline" } } },
    });
    expect(onlyServer.ok).toBe(false);
  });

  it("refuses answers to a question that isn't waiting", async () => {
    const agent = agentPausedOn([{ id: "i-m", value: elicitation }]);
    const built = await buildAnswersResume(agent, "t1", {
      answers: { "i-m": { q: { action: "decline" } } },
      questions: { "i-q": { action: "decline" } },
    });
    expect(built).toMatchObject({ ok: false, error: expect.stringMatching(/No question/) });
  });

  it("refuses when nothing is waiting", async () => {
    const built = await buildAnswersResume(agentPausedOn([]), "t1", {
      questions: { "i-q": { action: "decline" } },
    });
    expect(built).toMatchObject({ ok: false, error: expect.stringMatching(/Nothing/) });
  });
});

describe("buildResumeCommand across an upgrade", () => {
  const change = { askedOn: "11.2.0", current: "11.3.0" };
  /** `log_expense` as this release has it: `tip` is gone. */
  const current = () =>
    tool(async () => "ok", {
      name: "log_expense",
      description: "Log",
      schema: z.object({ amount: z.number(), note: z.string() }),
    });
  const pausedOn = (name: string, args: Record<string, unknown>, registered: unknown[]) => ({
    options: { tools: registered },
    graph: {
      getState: async () => ({
        tasks: [{ interrupts: [{ id: "i1", value: { actionRequests: [{ name, args }] } }] }],
        values: {
          messages: [new AIMessage({ content: "", tool_calls: [{ id: "c1", name, args }] })],
        },
      }),
    },
  });
  const decisionsOf = async (agent: unknown, from: typeof change | null = change) => {
    const built = await buildResumeCommand(agent, "t1", { c1: "allow" }, from);
    if (!built.ok) throw new Error(built.error);
    return (built.command.resume as { decisions: { type: string; message?: string }[] }).decisions;
  };
  beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  const withTip = { amount: 5, note: "Lunch", tip: 1 };

  it("sends back an approved call whose argument the tool would now silently drop", async () => {
    const [decision] = await decisionsOf(pausedOn("log_expense", withTip, [current()]));
    expect(decision.type).toBe("reject");
    expect(decision.message).toContain("APPROVED");
    expect(decision.message).toContain("v11.2.0 to v11.3.0");
    expect(decision.message).toContain("no longer used: tip");
  });

  it("checks the tool's own schema when a provider needed it rewritten", async () => {
    const rewritten = sanitizeTool(sanitizeTool(current() as never) as never);
    const [decision] = await decisionsOf(pausedOn("log_expense", withTip, [rewritten]));
    expect(decision.message).toContain("no longer used: tip");
  });

  it("reports the calls sent back, and an outdated step even when a denial sends it back", async () => {
    const approved = await buildResumeCommand(
      pausedOn("log_expense", withTip, [current()]),
      "t1",
      { c1: "allow" },
      change,
    );
    expect(approved).toMatchObject({
      outdated: true,
      sentBack: [{ id: "c1", name: "log_expense", message: expect.stringMatching(/^Not run/) }],
    });
    const denied = await buildResumeCommand(
      pausedOn("log_expense", withTip, [current()]),
      "t1",
      { c1: "deny" },
      change,
    );
    expect(denied).toMatchObject({ outdated: true, sentBack: [] });
  });

  it("runs a call that still fits, and any call when the release is the same or unknown", async () => {
    const fits = pausedOn("log_expense", { amount: 5, note: "Lunch" }, [current()]);
    expect(await decisionsOf(fits)).toEqual([{ type: "approve" }]);
    const outdated = pausedOn("log_expense", withTip, [current()]);
    expect(await decisionsOf(outdated, null)).toEqual([{ type: "approve" }]);
  });

  it("leaves a connected server's tool alone: its arguments aren't Cameron's to version", async () => {
    const mcp = pausedOn("mail_search", { q: "invoice" }, [current()]);
    expect(await decisionsOf(mcp)).toEqual([{ type: "approve" }]);
  });
});

describe("buildResumeCommand", () => {
  it("reports each paused call with the owner's decision, for the security log", async () => {
    const calls = [
      { id: "c1", name: "log_expense", args: { amount: 12 } },
      { id: "c2", name: "create_category", args: { name: "Pets" } },
    ];
    const agent = {
      graph: {
        getState: async () => ({
          tasks: [
            {
              interrupts: [
                {
                  id: "i1",
                  value: {
                    actionRequests: calls.map(({ name, args }) => ({ name, args })),
                    reviewConfigs: [],
                  },
                },
              ],
            },
          ],
          values: { messages: [new AIMessage({ content: "", tool_calls: calls })] },
        }),
      },
    };
    const built = await buildResumeCommand(agent, "t1", { c1: "allow", c2: "deny" });
    expect(built.ok && built.decided).toEqual([
      { name: "log_expense", decision: "allow" },
      { name: "create_category", decision: "deny" },
    ]);
    // A reason is flagged for the log, never carried into it.
    const reasoned = await buildResumeCommand(agent, "t1", {
      c1: "deny",
      c2: { decision: "deny", reason: "Use Pet care" },
    });
    expect(reasoned.ok && reasoned.decided).toEqual([
      { name: "log_expense", decision: "deny" },
      { name: "create_category", decision: "deny", withReason: true },
    ]);
    expect(reasoned.ok && reasoned.approved).toEqual([]);
  });
});
