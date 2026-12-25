import { describe, expect, it } from "vitest";
import { AIMessage } from "@langchain/core/messages";
import { MAX_DENY_REASON, type DecisionInput } from "@/lib/agent/denyReason";
import {
  DENIED_MESSAGE,
  HELD_BACK_MESSAGE,
  OUTDATED_STEP_MESSAGE,
  deniedMessage,
  outdatedMessage,
  readPendingBatch,
  resolveDecisions,
  type PausedCall,
} from "./approvalDecisions";

/**
 * The id -> position mapping for a paused approval batch (#45). The middleware aligns decisions
 * by position and its action requests carry no call id, so a wrong mapping approves a call the
 * user never clicked. Every refusal path is covered: a refusal is the only safe answer to doubt.
 */

const coffee: PausedCall = { id: "call_a", name: "log_expense", args: { amount: 12.5 } };
const dinner: PausedCall = { id: "call_b", name: "log_expense", args: { amount: 40 } };
const remove: PausedCall = { id: "call_c", name: "delete_transaction", args: { ids: ["t1"] } };

const requestsFor = (calls: PausedCall[]) => calls.map(({ name, args }) => ({ name, args }));

const resolve = (calls: PausedCall[], decisions: Record<string, DecisionInput>) =>
  resolveDecisions({ actionRequests: requestsFor(calls), pausedCalls: calls, decisions });

describe("resolveDecisions, for calls an upgrade left out of date", () => {
  const misfits = new Map([["call_a", "it changed"]]);
  const resolveOutdated = (decisions: Record<string, DecisionInput>) =>
    resolveDecisions({
      actionRequests: requestsFor([coffee, dinner]),
      pausedCalls: [coffee, dinner],
      decisions,
      misfits,
    });

  it("sends the whole approved step back, naming why on the call that no longer fits", () => {
    expect(resolveOutdated({ call_a: "allow", call_b: "allow" })).toEqual({
      ok: true,
      decisions: [
        { type: "reject", message: outdatedMessage("it changed") },
        { type: "reject", message: OUTDATED_STEP_MESSAGE },
      ],
    });
  });

  it("leaves a denial as a denial: the owner can always say no", () => {
    expect(resolveOutdated({ call_a: "deny", call_b: "allow" })).toEqual({
      ok: true,
      decisions: [
        { type: "reject", message: DENIED_MESSAGE },
        { type: "reject", message: HELD_BACK_MESSAGE },
      ],
    });
  });
});

describe("resolveDecisions", () => {
  it("approves a batch of one", () => {
    expect(resolve([coffee], { call_a: "allow" })).toEqual({
      ok: true,
      decisions: [{ type: "approve" }],
    });
  });

  it("denies a batch of one", () => {
    expect(resolve([coffee], { call_a: "deny" })).toEqual({
      ok: true,
      decisions: [{ type: "reject", message: DENIED_MESSAGE }],
    });
  });

  it("a denial's reason reaches the agent, framed as the owner's words", () => {
    expect(
      resolve([coffee], { call_a: { decision: "deny", reason: ' Wrong category, "Groceries" ' } }),
    ).toEqual({
      ok: true,
      decisions: [
        {
          type: "reject",
          message:
            'The user denied this action. The user\'s reason: "Wrong category, \\"Groceries\\""',
        },
      ],
    });
    expect(deniedMessage()).toBe(DENIED_MESSAGE);
  });

  it("a blank reason is a plain denial", () => {
    expect(resolve([coffee], { call_a: { decision: "deny", reason: "  " } })).toEqual({
      ok: true,
      decisions: [{ type: "reject", message: DENIED_MESSAGE }],
    });
  });

  it("a held-back sibling keeps its own message when the denial has a reason", () => {
    const result = resolve([coffee, dinner], {
      call_a: "allow",
      call_b: { decision: "deny", reason: "Too much" },
    });
    expect(result).toEqual({
      ok: true,
      decisions: [
        { type: "reject", message: HELD_BACK_MESSAGE },
        { type: "reject", message: deniedMessage("Too much") },
      ],
    });
  });

  it("refuses a reason on an approval, naming the call", () => {
    const result = resolve([coffee, dinner], {
      call_a: { decision: "allow", reason: "ok" } as unknown as DecisionInput,
      call_b: "deny",
    });
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/Only a denial.*call_a/) });
  });

  it("refuses an over-long reason, naming the call", () => {
    const result = resolve([coffee], {
      call_a: { decision: "deny", reason: "x".repeat(MAX_DENY_REASON + 1) },
    });
    expect(result).toEqual({
      ok: false,
      error: expect.stringMatching(new RegExp(`${MAX_DENY_REASON} characters: call_a`)),
    });
  });

  it("orders decisions by the paused calls, not by the order they were sent", () => {
    const result = resolve([coffee, dinner, remove], {
      call_c: "allow",
      call_a: "allow",
      call_b: "allow",
    });
    expect(result).toEqual({
      ok: true,
      decisions: [{ type: "approve" }, { type: "approve" }, { type: "approve" }],
    });
  });

  it("approving one call never approves its siblings", () => {
    // The original bug: one Approve click became an approval for the whole batch.
    const result = resolve([coffee, remove], { call_a: "allow", call_c: "deny" });
    if (!result.ok) throw new Error(result.error);
    expect(result.decisions[1]).toEqual({ type: "reject", message: DENIED_MESSAGE });
    expect(result.decisions.some((d) => d.type === "approve")).toBe(false);
  });

  it("an approved call beside a denial is held back with its own message, not silently dropped", () => {
    // The middleware drops approved siblings once anything is rejected; this makes that visible.
    const result = resolve([coffee, dinner], { call_a: "allow", call_b: "deny" });
    expect(result).toEqual({
      ok: true,
      decisions: [
        { type: "reject", message: HELD_BACK_MESSAGE },
        { type: "reject", message: DENIED_MESSAGE },
      ],
    });
  });

  it("refuses when a pending call has no decision", () => {
    const result = resolve([coffee, dinner], { call_a: "allow" });
    expect(result).toEqual({ ok: false, error: expect.stringContaining("call_b") });
  });

  it("refuses a decision for a call that is not pending", () => {
    const result = resolve([coffee], { call_a: "allow", call_zzz: "allow" });
    expect(result).toEqual({ ok: false, error: expect.stringContaining("call_zzz") });
  });

  it("refuses an empty decision set rather than defaulting", () => {
    expect(resolve([coffee], {}).ok).toBe(false);
  });

  it("refuses a value other than allow or deny", () => {
    const result = resolveDecisions({
      actionRequests: requestsFor([coffee]),
      pausedCalls: [coffee],
      decisions: { call_a: "approve" as never },
    });
    expect(result.ok).toBe(false);
  });

  it("refuses when nothing is awaiting approval", () => {
    const result = resolveDecisions({
      actionRequests: [],
      pausedCalls: [],
      decisions: { call_a: "allow" },
    });
    expect(result.ok).toBe(false);
  });

  it("refuses when the action requests do not line up with the paused calls", () => {
    // Same names, swapped args: a positional mapping would approve the wrong amount.
    const swapped = resolveDecisions({
      actionRequests: requestsFor([dinner, coffee]),
      pausedCalls: [coffee, dinner],
      decisions: { call_a: "allow", call_b: "deny" },
    });
    expect(swapped.ok).toBe(false);

    const short = resolveDecisions({
      actionRequests: requestsFor([coffee]),
      pausedCalls: [coffee, remove],
      decisions: { call_a: "allow", call_c: "allow" },
    });
    expect(short.ok).toBe(false);
  });
});

describe("readPendingBatch", () => {
  const snapshot = (calls: PausedCall[], requested: PausedCall[]) => ({
    tasks: [
      { interrupts: [{ value: { actionRequests: requestsFor(requested), reviewConfigs: [] } }] },
    ],
    values: {
      messages: [
        new AIMessage({
          content: "",
          tool_calls: calls.map((c) => ({ ...c, args: c.args as Record<string, unknown> })),
        }),
      ],
    },
  });

  it("takes the paused calls from the gate's requests, in order", () => {
    const batch = readPendingBatch(snapshot([coffee, dinner], [coffee, dinner]));
    expect(batch.pausedCalls.map((c) => c.id)).toEqual(["call_a", "call_b"]);
  });

  it("skips a call the gate didn't pause, such as one a task pre-approved", () => {
    const granted: PausedCall = { id: "call_g", name: "gmail_search", args: { q: "receipt" } };
    const batch = readPendingBatch(snapshot([granted, coffee], [coffee]));
    expect(batch.pausedCalls.map((c) => c.id)).toEqual(["call_a"]);
    expect(resolveDecisions({ ...batch, decisions: { call_a: "allow" } }).ok).toBe(true);
  });

  it("refuses to resume when a request matches no call", () => {
    const batch = readPendingBatch(snapshot([coffee], [dinner]));
    expect(batch.pausedCalls).toEqual([]);
    expect(resolveDecisions({ ...batch, decisions: {} }).ok).toBe(false);
  });
});
