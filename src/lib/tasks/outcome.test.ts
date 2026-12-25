import { describe, expect, it } from "vitest";
import { AIMessage, HumanMessage, type BaseMessage } from "@langchain/core/messages";
import { makeTask } from "@agentailor/agent-tasks/testing";
import {
  APPROVAL_PAUSES,
  MAX_SUMMARY_CHARS,
  summaryOf,
  continuationOf,
  outcomeOf,
  permanentFailureOf,
  taskMessage,
  taskThreadTitle,
} from "./outcome";
import type { GraphSnapshot } from "@/services/approvalDecisions";

const pausedOn = (name: string): GraphSnapshot => ({
  tasks: [{ interrupts: [{ value: { actionRequests: [{ name, args: {} }], reviewConfigs: [] } }] }],
  values: {
    messages: [new AIMessage({ content: "", tool_calls: [{ id: "c1", name, args: {} }] })],
  },
});

describe("outcomeOf", () => {
  it("is paused for approval when the gate holds a call", () => {
    expect(outcomeOf(pausedOn("log_expense"))).toEqual({ status: "paused", reason: "approval" });
  });

  it("is paused on a server's question, even for a granted tool", () => {
    const snapshot = {
      tasks: [
        {
          interrupts: [
            { value: { type: "mcp_elicitation", server: "mail", tool: "search", requests: {} } },
          ],
        },
      ],
    };
    expect(outcomeOf(snapshot)).toEqual({ status: "paused", reason: "server_request" });
  });

  it("is paused on Cameron's own question, which outranks a server's in the same step", () => {
    const question = {
      type: "owner_question",
      kind: "choice",
      question: "Which account?",
      options: [{ label: "CREDIT" }, { label: "CHECKING" }],
      allowOwnAnswer: true,
    };
    const elicitation = { type: "mcp_elicitation", server: "mail", tool: "search", requests: {} };
    expect(outcomeOf({ tasks: [{ interrupts: [{ value: question }] }] })).toEqual({
      status: "paused",
      reason: "question",
    });
    expect(
      outcomeOf({
        tasks: [{ interrupts: [{ value: elicitation }] }, { interrupts: [{ value: question }] }],
      }),
    ).toEqual({ status: "paused", reason: "question" });
  });

  it("is paused, not done, on any other interrupt", () => {
    expect(outcomeOf({ tasks: [{ interrupts: [{ value: "something else" }] }] })).toEqual({
      status: "paused",
      reason: "interrupt",
    });
  });

  it("is done when nothing is pending", () => {
    expect(outcomeOf({ tasks: [], values: { messages: [new AIMessage("All set.")] } })).toEqual({
      status: "done",
    });
  });
});

describe("taskMessage", () => {
  it("tells the agent the owner is away, then gives the brief verbatim", () => {
    const message = taskMessage(makeTask({ brief: "Summarize last week." }));
    expect(message).toContain("weekly-digest");
    expect(message).toContain("not here");
    expect(message.endsWith("Summarize last week.")).toBe(true);
  });

  it("names the run's own day, which stays today if it continues later", () => {
    const slot = new Date("2026-12-01T08:00:00Z");
    const message = taskMessage(makeTask(), [], { slot, timezone: "Europe/Paris", isSet: true });
    expect(message).toContain(
      "This run is for Tuesday 1 December 2026 (Europe/Paris). Treat that as today, even if it " +
        "continues on a later day.",
    );
    const unset = taskMessage(makeTask(), [], { slot, timezone: "UTC", isSet: false });
    expect(unset).toContain("(the server's time zone; the owner hasn't set theirs)");
  });

  it("tells the agent to ask with ask_owner, sign-ins included, never in its reply", () => {
    const message = taskMessage(makeTask());
    expect(message).toContain("ask with `ask_owner`");
    expect(message).toContain("never answered");
    expect(message).toContain("sign in on Connections");
    expect(message).not.toContain("say what it is and stop");
  });

  it("without grants, says everything needing approval pauses and names no granted tools", () => {
    const message = taskMessage(makeTask());
    expect(message).toContain(`Anything that needs their approval ${APPROVAL_PAUSES}`);
    expect(message).not.toContain("without asking");
  });

  it("says a result that comes back was approved and ran", () => {
    // Without it, an approved write was reported as still waiting (an email run did).
    expect(APPROVAL_PAUSES).toContain("they approved it and it ran: report it as done.");
  });

  it("names the run's granted tools and asks the report to say what changed without asking", () => {
    const message = taskMessage(makeTask({ brief: "Log invoices." }), [
      "log_expense",
      "gmail_get_message",
    ]);
    expect(message).toContain(
      "These tools run without asking, because the owner granted them to this task: " +
        `\`log_expense\`, \`gmail_get_message\`. Anything else that needs their approval ${APPROVAL_PAUSES}`,
    );
    expect(message).toContain("In your report, say which changes you made without asking.");
    expect(message.endsWith("Log invoices.")).toBe(true);
  });
});

describe("taskThreadTitle", () => {
  it("names the task and the slot's date", () => {
    const run = {
      id: "r",
      taskName: "weekly-digest",
      slot: new Date("2026-11-23T08:00:00Z"),
      trigger: "schedule" as const,
      status: "running" as const,
      startedAt: new Date(),
      attempts: 1,
    };
    expect(taskThreadTitle(makeTask(), run)).toBe("weekly-digest · 2026-11-23");
  });
});

describe("continuationOf", () => {
  const brief = new HumanMessage("Scheduled task: weekly-digest.");

  it("starts over when nothing was saved", () => {
    expect(continuationOf({ values: { messages: [] }, next: [] })).toBe("start");
    expect(continuationOf({})).toBe("start");
  });

  it("resumes when the graph stopped between steps", () => {
    expect(continuationOf({ values: { messages: [brief] }, next: ["model"] })).toBe("resume");
  });

  it("only records the outcome when it already finished or paused", () => {
    const done = { values: { messages: [brief, new AIMessage("Digest.")] }, next: [] };
    expect(continuationOf(done)).toBe("settled");
    expect(continuationOf({ ...pausedOn("log_expense"), next: ["tools"] })).toBe("settled");
  });
});

describe("permanentFailureOf", () => {
  const named = (name: string, message = name) => Object.assign(new Error(message), { name });

  it("returns running out of steps, and a missing model, as failures not worth retrying", () => {
    expect(permanentFailureOf(named("GraphRecursionError"))).toEqual({
      status: "failed",
      error: "Ran out of steps (limit 200).",
    });
    expect(permanentFailureOf(named("ModelNotConfiguredError", "No model."))).toEqual({
      status: "failed",
      error: "No model.",
    });
  });

  it("returns a run too long for the model: a retry would send the same request", () => {
    const outcome = permanentFailureOf(named("ContextOverflowError", "too many tokens"));
    expect(outcome).toMatchObject({ status: "failed" });
    expect(outcome).toHaveProperty("error", expect.stringContaining("too long"));
  });

  it("leaves everything else to be thrown, and retried", () => {
    expect(permanentFailureOf(new Error("429"))).toBeNull();
    expect(permanentFailureOf("not an error")).toBeNull();
  });
});

describe("summaryOf", () => {
  const snap = (...messages: BaseMessage[]): GraphSnapshot => ({ values: { messages } });

  it("is the last agent message with text, skipping a call-only one", () => {
    const report = new AIMessage("Spent €412.30 last week.");
    const calls = new AIMessage({
      content: "",
      tool_calls: [{ id: "c1", name: "log_expense", args: {} }],
    });
    expect(summaryOf(snap(new HumanMessage("brief"), report, calls))).toBe(
      "Spent €412.30 last week.",
    );
  });

  it("reads text blocks and is null with no agent text", () => {
    expect(summaryOf(snap(new AIMessage({ content: [{ type: "text", text: " Done. " }] })))).toBe(
      "Done.",
    );
    expect(summaryOf(snap(new HumanMessage("only the brief")))).toBeNull();
    expect(summaryOf({})).toBeNull();
  });

  it("does not save the previous turn's answer for a turn that is only a tool call", () => {
    const calls = new AIMessage({
      content: "",
      tool_calls: [{ id: "c1", name: "log_expense", args: {} }],
    });
    const first = [new HumanMessage("a receipt"), new AIMessage("Which category?")];
    expect(summaryOf(snap(...first, new HumanMessage("Home"), calls))).toBeNull();
  });

  it("caps a long report", () => {
    const out = summaryOf(snap(new AIMessage("x".repeat(MAX_SUMMARY_CHARS + 50))));
    expect(out).toHaveLength(MAX_SUMMARY_CHARS);
    expect(out?.endsWith("…")).toBe(true);
  });
});
