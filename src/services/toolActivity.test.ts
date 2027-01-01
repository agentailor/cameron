import { describe, expect, it } from "vitest";
import {
  buildThreadItems,
  pendingApprovalIds,
  pendingElicitationsIn,
  pendingQuestionsIn,
  turnEnds,
  type ToolActivityGroup,
} from "./toolActivity";
import { summarizeActivities } from "./toolSummary";
import type { AIMessageData, MessageResponse, ToolCall } from "@/types/message";

/**
 * Contract tests for pairing tool calls with their results. See docs/TESTING.md.
 *
 * The wire delivers a call and its result as two separate messages, and a PAUSED call gets no
 * result at all. Pairing by adjacency would look right in the common case and break exactly where
 * it matters — on the approval gate.
 */

function ai(id: string, content: string, toolCalls?: ToolCall[]): MessageResponse {
  return { type: "ai", data: { id, content, ...(toolCalls ? { tool_calls: toolCalls } : {}) } };
}

function pendingAi(id: string, ids: string[]): MessageResponse {
  return { type: "ai", data: { id, content: "", pendingToolCallIds: ids } };
}

function call(name: string, id: string, args: Record<string, unknown> = {}): ToolCall {
  return { name, args, id, type: "tool_call" };
}

function toolResult(callId: string, name: string, content = '{"ok":true}'): MessageResponse {
  return {
    type: "tool",
    data: { id: callId, content, status: "success", tool_call_id: callId, name },
  };
}

const groups = (items: ReturnType<typeof buildThreadItems>) =>
  items.filter((i): i is ToolActivityGroup => i.kind === "tools");

describe("buildThreadItems", () => {
  it("pairs a call with its result into one activity", () => {
    const items = buildThreadItems([
      ai("a1", "", [call("run_sql", "c1")]),
      toolResult("c1", "run_sql", '{"rowCount":37}'),
    ]);

    const [group] = groups(items);
    expect(group.activities).toHaveLength(1);
    expect(group.activities[0]).toMatchObject({ callId: "c1", name: "run_sql", isPending: false });
    expect(group.activities[0].result).not.toBeNull();
  });

  it("never renders a result as its own item", () => {
    // The whole point of the refactor: one operation, one card.
    const items = buildThreadItems([
      ai("a1", "", [call("run_sql", "c1")]),
      toolResult("c1", "run_sql"),
    ]);

    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("tools");
  });

  it("groups consecutive calls into one card", () => {
    const items = buildThreadItems([
      ai("a1", "", [call("describe_finance_schema", "c1")]),
      toolResult("c1", "describe_finance_schema"),
      ai("a2", "", [call("run_sql", "c2")]),
      toolResult("c2", "run_sql"),
      ai("a3", "", [call("render_chart", "c3")]),
      toolResult("c3", "render_chart"),
    ]);

    const g = groups(items);
    expect(g).toHaveLength(1);
    expect(g[0].activities.map((a) => a.name)).toEqual([
      "describe_finance_schema",
      "run_sql",
      "render_chart",
    ]);
  });

  it("starts a new group when the agent says something between calls", () => {
    const items = buildThreadItems([
      ai("a1", "", [call("run_sql", "c1")]),
      toolResult("c1", "run_sql"),
      ai("a2", "Here is what I found."),
      ai("a3", "", [call("render_chart", "c2")]),
      toolResult("c2", "render_chart"),
    ]);

    expect(groups(items)).toHaveLength(2);
    expect(items.map((i) => i.kind)).toEqual(["tools", "message", "tools"]);
  });

  it("marks a paused call pending and leaves its result null", () => {
    // A gated call has NO result message — pairing by adjacency would mis-assign the next one.
    const items = buildThreadItems([
      ai("a1", "", [call("log_expense", "c1", { amount: 4.5 })]),
      pendingAi("a1", ["c1"]),
    ]);

    const [group] = groups(items);
    expect(group.activities[0]).toMatchObject({
      callId: "c1",
      isPending: true,
      isGated: true,
      result: null,
    });
  });

  it("shows the approval gate for a paused MCP call, and not for a built-in read", () => {
    const messages = [
      ai("a1", "", [call("bank_get_balance", "c1"), call("run_sql", "c2")]),
      pendingAi("a1", ["c1", "c2"]),
    ];

    const [group] = groups(buildThreadItems(messages));
    expect(group.activities.map((a) => [a.name, a.isGated])).toEqual([
      ["bank_get_balance", true],
      ["run_sql", false],
    ]);
    expect(pendingApprovalIds(messages)).toEqual(["c1"]);
  });

  it("clears pending once the call has actually run", () => {
    const items = buildThreadItems([
      ai("a1", "", [call("log_expense", "c1")]),
      pendingAi("a1", ["c1"]),
      toolResult("c1", "log_expense"),
    ]);

    const [group] = groups(items);
    // A result settles it: approving must not leave the gate showing.
    expect(group.activities[0].isPending).toBe(false);
    expect(group.activities[0].result).not.toBeNull();
  });

  it("treats a call with no result yet as running, not pending", () => {
    const items = buildThreadItems([ai("a1", "", [call("run_sql", "c1")])]);
    const [group] = groups(items);
    expect(group.activities[0]).toMatchObject({ isPending: false, result: null });
    expect(group.activities[0].isUnfinished).toBe(false);
  });

  it("marks a call with no result as unfinished once nothing is running", () => {
    // A run that died mid-call saved the call and no result; on reload it is not running.
    const items = buildThreadItems([ai("a1", "", [call("run_sql", "c1")])], { settled: true });
    expect(groups(items)[0].activities[0]).toMatchObject({ isUnfinished: true, result: null });
  });

  it("never marks a call awaiting approval as unfinished", () => {
    const items = buildThreadItems(
      [ai("a1", "", [call("log_expense", "c1")]), pendingAi("a1", ["c1"])],
      { settled: true },
    );
    expect(groups(items)[0].activities[0]).toMatchObject({ isPending: true, isUnfinished: false });
  });

  it("keeps a result whose call never streamed rather than dropping it", () => {
    const items = buildThreadItems([toolResult("orphan", "run_sql")]);
    const [group] = groups(items);
    expect(group.activities[0]).toMatchObject({ callId: "orphan", name: "run_sql" });
  });

  it("renders human and error messages untouched", () => {
    const items = buildThreadItems([
      { type: "human", data: { id: "h1", content: "hi" } },
      { type: "error", data: { id: "e1", content: "boom" } },
    ]);
    expect(items.map((i) => i.kind)).toEqual(["message", "message"]);
  });

  it("drops an AI message that carries neither text nor calls", () => {
    const items = buildThreadItems([ai("a1", "")]);
    expect(items).toHaveLength(0);
  });

  it("keeps text and its own tool calls together in order", () => {
    const items = buildThreadItems([
      ai("a1", "Let me check.", [call("run_sql", "c1")]),
      toolResult("c1", "run_sql"),
    ]);
    expect(items.map((i) => i.kind)).toEqual(["message", "tools"]);
  });

  it("deduplicates by type+id without dropping a distinct message", () => {
    // An AI message and a tool message can share an id; they are different namespaces.
    const items = buildThreadItems([
      ai("dup", "hello"),
      ai("dup", "hello"),
      { type: "human", data: { id: "dup", content: "hi" } },
    ]);
    expect(items).toHaveLength(2);
  });

  it("treats a replayed calls-only message as having no text", () => {
    // A reloaded thread stores content as an array whose blocks include `tool_call` entries.
    // Counting array length instead of extracting text would split the group and render an
    // empty bubble — verified against real /api/agent/history output.
    const replayed: MessageResponse = {
      type: "ai",
      data: {
        id: "a1",
        content: [{ type: "tool_call", name: "run_sql", args: {}, id: "c1" }] as never,
        tool_calls: [call("run_sql", "c1")],
      },
    };

    const items = buildThreadItems([replayed, toolResult("c1", "run_sql")]);
    expect(items.map((i) => i.kind)).toEqual(["tools"]);
  });

  it("keeps a replayed text+calls message as one message plus one group", () => {
    const replayed: MessageResponse = {
      type: "ai",
      data: {
        id: "a1",
        content: [
          { type: "text", text: "Let me check." },
          { type: "tool_call", name: "run_sql", args: {}, id: "c1" },
        ] as never,
        tool_calls: [call("run_sql", "c1")],
      },
    };

    const items = buildThreadItems([replayed, toolResult("c1", "run_sql")]);
    expect(items.map((i) => i.kind)).toEqual(["message", "tools"]);
  });
});

describe("summarizeActivities", () => {
  const activity = (over: Partial<Parameters<typeof summarizeActivities>[0][number]> = {}) => ({
    callId: "c1",
    name: "run_sql",
    args: {},
    result: toolResult("c1", "run_sql", '{"rowCount":37}'),
    isPending: false,
    isUnfinished: false,
    isReplaced: false,
    isGated: false,
    ...over,
  });

  it("gives a single call its own gist", () => {
    expect(summarizeActivities([activity()])).toBe("run_sql · 37 rows");
  });

  it("counts instead of guessing when several tools ran", () => {
    // No summary spans differently-shaped payloads, so counting is the only honest claim.
    expect(summarizeActivities([activity(), activity({ callId: "c2" })])).toBe("2 tools called");
  });

  it("names a single call with no readable gist", () => {
    expect(
      summarizeActivities([
        activity({ name: "load_skill", result: toolResult("c1", "load_skill", "plain text") }),
      ]),
    ).toBe("load_skill");
  });

  it("reports a pending call as awaiting approval", () => {
    expect(summarizeActivities([activity({ isPending: true, result: null })])).toBe(
      "awaiting approval",
    );
  });

  it("reports a call with no result yet as running", () => {
    expect(summarizeActivities([activity({ result: null })])).toBe("running…");
  });

  it("reports a call the run stopped on as not finished", () => {
    expect(summarizeActivities([activity({ result: null, isUnfinished: true })])).toBe(
      "run_sql · did not finish",
    );
  });

  it("says 'written' only for a tool that actually writes", () => {
    // `ok: true` is the same payload either way; only the tool says whether anything was written.
    expect(
      summarizeActivities([
        activity({ name: "log_expense", result: toolResult("c1", "log_expense", '{"ok":true}') }),
      ]),
    ).toBe("log_expense · written");
    expect(
      summarizeActivities([
        activity({ name: "load_skill", result: toolResult("c1", "load_skill", '{"ok":true}') }),
      ]),
    ).toBe("load_skill · ok");
  });
});

describe("an approval replaced by a new message", () => {
  const human = (id: string, replacedCallIds?: string[]): MessageResponse => ({
    type: "human",
    data: { id, content: "no, make it 15", ...(replacedCallIds && { replacedCallIds }) },
  });
  const only = (messages: MessageResponse[]) =>
    groups(buildThreadItems(messages, { settled: true }))[0].activities[0];

  it("can no longer be decided once a message follows it, before any reload", () => {
    const messages = [
      ai("a1", "", [call("log_expense", "c1")]),
      pendingAi("a1", ["c1"]),
      human("h1"),
    ];
    expect(pendingApprovalIds(messages)).toEqual([]);
    expect(only(messages)).toMatchObject({ isReplaced: true, isPending: false });
  });

  it("is still known after a reload, from the message that replaced it", () => {
    const activity = only([ai("a1", "", [call("log_expense", "c1")]), human("h1", ["c1"])]);
    expect(activity).toMatchObject({ isReplaced: true, isUnfinished: false });
    expect(summarizeActivities([activity])).toBe("log_expense · not run");
  });

  it("never claims 'not run' for a call cut off partway", () => {
    expect(only([ai("a1", "", [call("log_expense", "c1")]), human("h1")])).toMatchObject({
      isReplaced: false,
      isUnfinished: true,
    });
  });

  it("leaves an approved call that ran alone", () => {
    const activity = only([
      ai("a1", "", [call("log_expense", "c1")]),
      pendingAi("a1", ["c1"]),
      toolResult("c1", "log_expense"),
      human("h1"),
    ]);
    expect(activity).toMatchObject({ isReplaced: false, isPending: false });
  });

  it("keeps an approval asked after the last message", () => {
    const messages = [
      human("h1"),
      ai("a1", "", [call("log_expense", "c1")]),
      pendingAi("a1", ["c1"]),
    ];
    expect(pendingApprovalIds(messages)).toEqual(["c1"]);
  });
});

describe("pendingApprovalIds", () => {
  it("lists every gated call of a paused batch, so each gets its own decision (#45)", () => {
    const messages = [
      ai("a1", "", [
        call("log_expense", "c1"),
        call("run_sql", "c2"),
        call("delete_transaction", "c3"),
      ]),
      toolResult("c2", "run_sql"),
      pendingAi("a1", ["c1", "c3"]),
    ];
    expect(pendingApprovalIds(messages)).toEqual(["c1", "c3"]);
  });

  it("drops a call once its result arrives", () => {
    const messages = [
      ai("a1", "", [call("log_expense", "c1")]),
      pendingAi("a1", ["c1"]),
      toolResult("c1", "log_expense"),
    ];
    expect(pendingApprovalIds(messages)).toEqual([]);
  });

  it("never treats a read-only call as needing approval", () => {
    const messages = [ai("a1", "", [call("run_sql", "c1")]), pendingAi("a1", ["c1"])];
    expect(pendingApprovalIds(messages)).toEqual([]);
  });
});

describe("server questions (MCP elicitation)", () => {
  const question = {
    interruptId: "int-1",
    toolCallId: "m1",
    server: "mail",
    tool: "search_threads",
    requests: { choice: { message: "Allow?", requestedSchema: { properties: {} } } },
  };
  const marker: MessageResponse = {
    type: "ai",
    data: { id: "elicit-int-1", content: "", pendingElicitations: [question] },
  };

  it("puts the question on its call, never as an approval or an unfinished call", () => {
    const messages = [
      ai("a1", "", [call("mail_search_threads", "m1")]),
      pendingAi("a1", ["m1"]),
      marker,
    ];
    const [activity] = groups(buildThreadItems(messages, { settled: true }))[0].activities;
    expect(activity.elicitation).toEqual(question);
    expect(activity.isPending).toBe(false);
    expect(activity.isUnfinished).toBe(false);
    expect(pendingApprovalIds(messages)).toEqual([]);
  });

  it("drops a question the owner moved past with a new message", () => {
    const later: MessageResponse = { type: "human", data: { id: "h2", content: "never mind" } };
    const messages = [ai("a1", "", [call("mail_search_threads", "m1")]), marker, later];
    expect(pendingElicitationsIn(messages)).toEqual([]);
    const [activity] = groups(buildThreadItems(messages))[0].activities;
    expect(activity.elicitation).toBeUndefined();
  });

  it("drops the question once the call has a result", () => {
    const messages = [
      ai("a1", "", [call("mail_search_threads", "m1")]),
      marker,
      toolResult("m1", "mail_search_threads"),
    ];
    const [activity] = groups(buildThreadItems(messages))[0].activities;
    expect(activity.elicitation).toBeUndefined();
  });
});

describe("Cameron's questions (ask_owner)", () => {
  const pending = {
    interruptId: "int-q",
    toolCallId: "q1",
    question: {
      type: "owner_question" as const,
      kind: "choice" as const,
      toolCallId: "q1",
      question: "Which account?",
      options: [{ label: "CREDIT" }, { label: "CHECKING" }],
      allowOwnAnswer: true,
    },
  };
  const marker: MessageResponse = {
    type: "ai",
    data: { id: "elicit-int-q", content: "", pendingQuestions: [pending] },
  };

  it("puts the question on its call, never as an approval or an unfinished call", () => {
    const messages = [ai("a1", "", [call("ask_owner", "q1")]), marker];
    expect(pendingQuestionsIn(messages)).toEqual([pending]);
    const [activity] = groups(buildThreadItems(messages, { settled: true }))[0].activities;
    expect(activity.question).toEqual(pending);
    expect(activity.isPending).toBe(false);
    expect(activity.isUnfinished).toBe(false);
    expect(pendingApprovalIds(messages)).toEqual([]);
    expect(summarizeActivities([activity])).toBe("ask_owner · waiting for your answer");
  });

  it("drops the question once the call has its answer", () => {
    const messages = [
      ai("a1", "", [call("ask_owner", "q1")]),
      marker,
      toolResult("q1", "ask_owner", '{"ok":true,"answered":true,"choice":"CREDIT"}'),
    ];
    const [activity] = groups(buildThreadItems(messages))[0].activities;
    expect(activity.question).toBeUndefined();
    expect(summarizeActivities([activity])).toBe("ask_owner · answered");
  });

  it("says when the owner declined", () => {
    const messages = [
      ai("a1", "", [call("ask_owner", "q1")]),
      toolResult("q1", "ask_owner", '{"ok":true,"answered":false,"declined":true}'),
    ];
    const [activity] = groups(buildThreadItems(messages))[0].activities;
    expect(summarizeActivities([activity])).toBe("ask_owner · declined");
  });

  it("is replaced by the owner's next message, live and reloaded", () => {
    const next = (data: object): MessageResponse => ({
      type: "human",
      data: { id: "h2", content: "never mind", ...data },
    });
    const asked = ai("a1", "", [call("ask_owner", "q1")]);
    // Live, the marker is still in the list; a reload has only what the message recorded.
    for (const messages of [
      [asked, marker, next({})],
      [asked, next({ replacedCallIds: ["q1"] })],
    ]) {
      const [activity] = groups(buildThreadItems(messages, { settled: true }))[0].activities;
      expect(activity.isReplaced).toBe(true);
      expect(activity.isUnfinished).toBe(false);
      expect(activity.question).toBeUndefined();
      expect(pendingQuestionsIn(messages)).toEqual([]);
    }
  });

  it("is a question, not an approval, once the write in its step was approved", () => {
    const step = ai("a1", "", [call("ask_owner", "q1"), call("log_expense", "w1")]);
    (step.data as AIMessageData).pendingToolCallIds = ["q1", "w1"];
    const messages = [step, toolResult("w1", "log_expense"), marker];
    const [ask] = groups(buildThreadItems(messages, { settled: true }))[0].activities;
    expect(ask.question).toEqual(pending);
    expect(ask.isPending).toBe(false);
    expect(pendingApprovalIds(messages)).toEqual([]);
  });

  it("keeps a server's question and Cameron's on one marker", () => {
    const both: MessageResponse = {
      type: "ai",
      data: {
        id: "elicit-int-1",
        content: "",
        pendingElicitations: [
          { interruptId: "int-1", server: "mail", tool: "search", requests: {} },
        ],
        pendingQuestions: [pending],
      },
    };
    expect(pendingQuestionsIn([both])).toEqual([pending]);
    expect(pendingElicitationsIn([both])).toHaveLength(1);
  });
});

describe("release change on a pending call", () => {
  const change = { askedOn: "11.0.0", current: "11.0.1" };
  const paused = (extra: object): MessageResponse => ({
    type: "ai",
    data: {
      id: "a1",
      content: "",
      tool_calls: [call("log_expense", "c1")],
      pendingToolCallIds: ["c1"],
      ...extra,
    },
  });

  it("is exposed to the pending call's activity", () => {
    const [group] = groups(buildThreadItems([paused({ releaseChange: change })]));
    expect(group.activities[0].isPending).toBe(true);
    expect(group.activities[0].releaseChange).toEqual(change);
  });

  it("is absent when the pause recorded no release change", () => {
    const [group] = groups(buildThreadItems([paused({})]));
    expect(group.activities[0].releaseChange).toBeUndefined();
  });

  it("is not on a call that already has a result", () => {
    const [group] = groups(
      buildThreadItems([paused({ releaseChange: change }), toolResult("c1", "log_expense")]),
    );
    expect(group.activities[0].releaseChange).toBeUndefined();
  });
});

describe("model changes", () => {
  const A = { provider: "anthropic", model: "a" };
  const B = { provider: "google", model: "b" };
  const by = (id: string, model: object, content = id): MessageResponse =>
    ({ type: "ai", data: { id, content, model } }) as MessageResponse;
  const changes = (messages: MessageResponse[]) =>
    buildThreadItems(messages).flatMap((i) => (i.kind === "modelChange" ? [[i.from, i.to]] : []));

  it("puts one line before the first reply of another model", () => {
    const items = buildThreadItems([by("1", A), ai("2", "x"), by("3", B), ai("4", "y")]);
    expect(items.map((i) => i.kind)).toEqual([
      "message",
      "message",
      "modelChange",
      "message",
      "message",
    ]);
  });

  it("says nothing for the first known model, which is not a change", () => {
    expect(changes([ai("old", "x"), by("1", A)])).toEqual([]);
  });

  it("says nothing when a live reply repeats the model without its reported name", () => {
    expect(changes([by("1", { ...A, reported: "a-1" }), by("2", A)])).toEqual([]);
  });

  it("says when only the provider's name for it moved", () => {
    const [was, is] = [
      { ...A, reported: "a-1" },
      { ...A, reported: "a-2" },
    ];
    expect(changes([by("1", was), by("2", A), by("3", is)])).toEqual([[was, is]]);
  });

  it("counts a reply that only called tools", () => {
    const calls = {
      type: "ai",
      data: { id: "2", content: "", model: B, tool_calls: [call("run_sql", "c")] },
    } as MessageResponse;
    expect(buildThreadItems([by("1", A), calls]).map((i) => i.kind)).toEqual([
      "message",
      "modelChange",
      "tools",
    ]);
  });
});

describe("turnEnds", () => {
  const owner = (id: string): MessageResponse => ({ type: "human", data: { id, content: id } });
  const ends = (messages: MessageResponse[]) => [...turnEnds(buildThreadItems(messages))];

  it("is the last thing under each of the owner's messages, text or tools", () => {
    expect(
      ends([
        owner("h1"),
        ai("1", "", [call("run_sql", "c1")]),
        toolResult("c1", "run_sql"),
        ai("2", "€12"),
        owner("h2"),
        ai("3", "logging it", [call("log_expense", "c2")]),
      ]),
    ).toEqual([
      ["ai-2", "h1"],
      ["tools-3", "h2"],
    ]);
  });

  it("is nothing for a message not answered yet", () => {
    expect(ends([owner("h1")])).toEqual([]);
  });
});
