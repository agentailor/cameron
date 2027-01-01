import { describe, expect, it } from "vitest";
import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { addUp, runUsageOf, threadUsageOf, turnIdOf, usageOfReply } from "./usage";

const reply = (input: number, output: number, extra: object = {}) =>
  new AIMessage({
    id: `r${input}`,
    content: "x",
    usage_metadata: { input_tokens: input, output_tokens: output, total_tokens: input + output },
    ...extra,
  });
const owner = (id: string) => new HumanMessage({ id, content: "?" });
const openRouter = (usage: object) => ({ response_metadata: { usage } });
const call = (input: number, output: number, cost: number | null = null) => ({
  input,
  cacheRead: null,
  cacheWrite: null,
  output,
  cost,
});

describe("usageOfReply", () => {
  it("reads tokens, the cached part and OpenRouter's cost", () => {
    const message = new AIMessage({
      content: "x",
      usage_metadata: {
        input_tokens: 18265,
        output_tokens: 120,
        total_tokens: 18385,
        input_token_details: { cache_read: 18121 },
      },
      ...openRouter({
        cost: 0.00025911,
        is_byok: false,
        cost_details: { upstream_inference_cost: 0.00025911 },
        prompt_tokens_details: { cached_tokens: 18121, cache_write_tokens: 140 },
      }),
    });
    expect(usageOfReply(message)).toEqual({
      input: 18265,
      cacheRead: 18121,
      cacheWrite: 140,
      output: 120,
      cost: 0.00025911,
    });
  });

  it("adds the provider's charge to OpenRouter's fee with the owner's own key", () => {
    const byok = (cost_details: object) =>
      usageOfReply(reply(10, 1, openRouter({ cost: 0.01, is_byok: true, cost_details }))).cost;
    expect(byok({ upstream_inference_cost: 0.2 })).toBeCloseTo(0.21);
    // The fee alone would look like the whole price.
    expect(byok({})).toBeNull();
  });

  it("never takes a bare cost field for dollars", () => {
    expect(usageOfReply(reply(10, 1, openRouter({ cost: 42 }))).cost).toBeNull();
  });

  it("says not reported, never zero", () => {
    const nothing = { input: null, output: null, cost: null };
    expect(usageOfReply(new AIMessage("x"))).toMatchObject(nothing);
    expect(usageOfReply(reply(0, 0))).toMatchObject(nothing);
  });

  it("counts the thinking a provider reports in the total only", () => {
    const message = new AIMessage({
      content: "x",
      usage_metadata: { input_tokens: 100, output_tokens: 20, total_tokens: 170 },
    });
    expect(usageOfReply(message).output).toBe(70);
  });
});

describe("addUp", () => {
  it("marks a cost as partial when only some calls reported one", () => {
    expect(addUp([call(10, 1, 0.5), call(20, 2)])).toMatchObject({
      calls: 2,
      input: 30,
      output: 3,
      cost: 0.5,
      costPartial: true,
    });
    expect(addUp([call(10, 1, 0.5)]).costPartial).toBe(false);
  });

  it("has no cost when none was reported, and keeps a real zero", () => {
    expect(addUp([call(10, 1)]).cost).toBeNull();
    expect(addUp([call(10, 1, 0)]).cost).toBe(0);
  });
});

/** The row of a call: `replyId` as the saved reply with that input has it. */
const row = (messageId: string, input: number, output: number, replyId = `r${input}`) => ({
  ...call(input, output),
  messageId,
  replyId,
});

describe("threadUsageOf", () => {
  const messages = [
    owner("h1"),
    reply(100, 10),
    reply(200, 20),
    owner("h2"),
    reply(300, 30),
    owner("h3"),
  ];

  it("reads a chat from before recording from its replies", () => {
    const usage = threadUsageOf(messages, []);
    expect(usage.turns.map((t) => [t.messageId, t.calls, t.input])).toEqual([
      ["h1", 2, 300],
      ["h2", 1, 300],
    ]);
    expect(usage.total).toMatchObject({ calls: 3, input: 600, output: 60 });
    expect(usage.context).toBe(330);
  });

  it("uses what was recorded instead of the replies, never both", () => {
    // The turn also read a document, which no saved reply shows.
    const recorded = [row("h2", 300, 30), row("h2", 5000, 400, "reading")];
    const usage = threadUsageOf(messages, recorded);
    expect(usage.turns[1]).toMatchObject({ messageId: "h2", calls: 2, input: 5300 });
    expect(usage.total).toMatchObject({ calls: 4, input: 5600 });
    // The reading isn't part of the conversation's length.
    expect(usage.context).toBe(330);
  });

  it("adds the replies from before recording to a turn resumed after it", () => {
    // h1's first reply was saved, the turn paused, and only the resume was recorded.
    const usage = threadUsageOf(messages, [row("h1", 200, 20)]);
    expect(usage.turns[0]).toMatchObject({ messageId: "h1", calls: 2, input: 300 });
    expect(usage.total).toMatchObject({ calls: 3, input: 600 });
  });

  it("doesn't pass an earlier reply's size for the length now", () => {
    const silent = [...messages, new AIMessage({ id: "r0", content: "x" })];
    expect(threadUsageOf(silent, []).context).toBeNull();
  });

  it("has nothing to say about an empty chat", () => {
    expect(threadUsageOf([], [])).toMatchObject({ context: null, turns: [], total: { calls: 0 } });
  });
});

describe("runUsageOf", () => {
  const messages = [owner("h1"), reply(100, 10), reply(200, 20), owner("h2"), reply(300, 30)];

  it("adds a task run's replies from before recording", () => {
    const task = messages.slice(0, 3);
    expect(runUsageOf(task, [row("h1", 200, 20)], true)).toMatchObject({ calls: 2, input: 300 });
    expect(runUsageOf(task, [], true)).toMatchObject({ calls: 2, input: 300 });
  });

  it("reads only its own message's replies from a thread other runs share", () => {
    const usage = runUsageOf(messages, [row("h1", 200, 20)], false);
    expect(usage).toMatchObject({ calls: 2, input: 300 });
    expect(runUsageOf(messages, [], false)).toBeNull();
  });
});

it("finds the message being answered", () => {
  expect(turnIdOf([owner("h1"), reply(1, 1), owner("h2"), reply(1, 1)])).toBe("h2");
  expect(turnIdOf(undefined)).toBeNull();
});
