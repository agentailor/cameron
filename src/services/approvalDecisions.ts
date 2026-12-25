import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { Command } from "@langchain/langgraph";
import type { Decision, HITLRequest, HITLResponse } from "langchain";
import { MAX_DENY_REASON, parseDecision, type DecisionInput } from "@/lib/agent/denyReason";

/**
 * Turns the client's per-call decisions into the middleware's positional `decisions` array.
 *
 * `humanInTheLoopMiddleware` batches every gated call of one AI message into one interrupt and
 * aligns decisions by POSITION, while its `actionRequests` carry no call id. The client decides by
 * call id, so the order is rebuilt from the paused AI message's gated calls — and checked against
 * the action requests, because a wrong alignment approves a call the user never clicked.
 *
 * Pure (no graph, no DB) so the mapping is unit-tested. Every doubt is a refusal: a decision is
 * never defaulted, and never copied from another call.
 */

export const DENIED_MESSAGE = "The user denied this action.";

/** A denial's rejection message: the owner's reason, quoted as theirs, after the fixed one. */
export function deniedMessage(reason?: string): string {
  return reason ? `${DENIED_MESSAGE} The user's reason: ${JSON.stringify(reason)}` : DENIED_MESSAGE;
}

/**
 * Sent for an APPROVED call in a batch that also has a denial. The middleware drops approved
 * siblings when anything is rejected and returns to the model, so without this the call would
 * vanish from the history and the model could believe it ran.
 */
export const HELD_BACK_MESSAGE =
  "Not run. The user APPROVED this action, but denied another one requested in the same step, " +
  "and a denial sends the whole step back to you. Request this action again to run it; it will " +
  "be reviewed again.";

/** Sent for an APPROVED call whose arguments an upgrade left out of date (`misfitsAcross`). */
export function outdatedMessage(why: string): string {
  return (
    `Not run. The user APPROVED this action, but ${why}. Request it again with the tool's current ` +
    "arguments; it will be reviewed again."
  );
}

/** Its approved siblings: the step runs together or not at all, as with a denial. */
export const OUTDATED_STEP_MESSAGE =
  "Not run. The user APPROVED this action, but another one requested in the same step no longer " +
  "fits its tool after an update, and the step goes back to you as a whole. Request this action " +
  "again to run it; it will be reviewed again.";

/** A gated tool call on the paused AI message, in the order the middleware saw it. */
export interface PausedCall {
  id: string;
  name: string;
  args: unknown;
}

export interface PendingAction {
  name: string;
  args: unknown;
}

export interface PendingBatch {
  actionRequests: PendingAction[];
  pausedCalls: PausedCall[];
}

/** Snapshot shape read here: `agent.graph.getState()`'s tasks and values. */
export interface GraphSnapshot {
  tasks?: { interrupts?: { value: unknown }[] }[];
  values?: { messages?: BaseMessage[] };
}

/**
 * The batch a thread is paused on. Shared by the app's resume path and the eval harness, so both
 * answer the gate the same way. The middleware gates the LAST AI message's calls, in order.
 */
export function readPendingBatch(snapshot: GraphSnapshot): PendingBatch {
  const pending = snapshot.tasks
    ?.flatMap((t) => t.interrupts ?? [])
    .map((i) => i.value as HITLRequest | undefined)
    .find((v) => v && Array.isArray(v.actionRequests));

  const messages = snapshot.values?.messages ?? [];
  const paused = [...messages].reverse().find((m) => AIMessage.isInstance(m)) as
    AIMessage | undefined;

  const actionRequests = (pending?.actionRequests ?? []).map((a) => ({
    name: a.name,
    args: a.args,
  }));
  return {
    actionRequests,
    pausedCalls: matchRequests(paused?.tool_calls ?? [], actionRequests),
  };
}

const sameCall = (a: { name: string; args: unknown }, b: { name: string; args: unknown }) =>
  a.name === b.name && JSON.stringify(a.args) === JSON.stringify(b.args);

/**
 * The calls the gate paused: the message's calls matching its requests, in order. Matched rather
 * than re-derived from `requiresApproval`, because a task's grants exempt calls the predicate
 * would name, and a mismatch must refuse the resume, never misalign it. An unmatched request ends
 * the match, so `resolveDecisions` sees fewer calls than requests and refuses.
 */
function matchRequests(
  calls: { id?: string; name: string; args: unknown }[],
  requests: PendingAction[],
): PausedCall[] {
  const matched: PausedCall[] = [];
  let next = 0;
  for (const call of calls) {
    if (next < requests.length && sameCall(call, requests[next])) {
      matched.push({ id: call.id ?? "", name: call.name, args: call.args });
      next++;
    }
  }
  return matched;
}

export type ResolvedDecisions = { ok: true; decisions: Decision[] } | { ok: false; error: string };

const refuse = (error: string): ResolvedDecisions => ({ ok: false, error });

export function resolveDecisions(input: {
  actionRequests: PendingAction[];
  pausedCalls: PausedCall[];
  decisions: Record<string, DecisionInput>;
  /** Paused calls that no longer fit their tool, and why. Approved ones are sent back, not run. */
  misfits?: ReadonlyMap<string, string>;
}): ResolvedDecisions {
  const { actionRequests, pausedCalls, decisions, misfits = new Map<string, string>() } = input;

  if (actionRequests.length === 0) return refuse("Nothing is awaiting approval in this thread.");

  const aligned =
    pausedCalls.length === actionRequests.length &&
    pausedCalls.every(
      (call, i) =>
        call.name === actionRequests[i].name &&
        JSON.stringify(call.args) === JSON.stringify(actionRequests[i].args),
    );
  if (!aligned) {
    return refuse("The pending approvals could not be matched to their tool calls; nothing ran.");
  }

  const pausedIds = new Set(pausedCalls.map((c) => c.id));
  const unknown = Object.keys(decisions).filter((id) => !pausedIds.has(id));
  if (unknown.length > 0) {
    return refuse(`Decision for a call that is not awaiting approval: ${unknown.join(", ")}.`);
  }

  const missing = pausedCalls.filter((c) => !Object.hasOwn(decisions, c.id)).map((c) => c.id);
  if (missing.length > 0) {
    return refuse(`Every pending call needs a decision; missing: ${missing.join(", ")}.`);
  }

  const parsed = new Map(pausedCalls.map((c) => [c.id, parseDecision(decisions[c.id])]));
  const failing = (error: string) =>
    pausedCalls.filter((c) => {
      const p = parsed.get(c.id)!;
      return !p.ok && p.error === error;
    });
  const invalid = failing("invalid");
  if (invalid.length > 0) {
    return refuse(
      `A decision must be "allow", "deny" or { "decision": "deny", "reason": "…" }: ` +
        `${invalid.map((c) => c.id).join(", ")}.`,
    );
  }
  const onAllow = failing("reason_on_allow");
  if (onAllow.length > 0) {
    return refuse(`Only a denial takes a reason: ${onAllow.map((c) => c.id).join(", ")}.`);
  }
  const tooLong = failing("reason_too_long");
  if (tooLong.length > 0) {
    return refuse(
      `A reason is at most ${MAX_DENY_REASON} characters: ${tooLong.map((c) => c.id).join(", ")}.`,
    );
  }

  const read = (id: string) => parsed.get(id) as { decision: "allow" | "deny"; reason?: string };
  const anyDenied = pausedCalls.some((c) => read(c.id).decision === "deny");
  const anyOutdated = pausedCalls.some((c) => misfits.has(c.id));
  return {
    ok: true,
    decisions: pausedCalls.map((call): Decision => {
      const { decision, reason } = read(call.id);
      if (decision === "deny") return { type: "reject", message: deniedMessage(reason) };
      if (anyDenied) return { type: "reject", message: HELD_BACK_MESSAGE };
      const outdated = misfits.get(call.id);
      if (outdated) return { type: "reject", message: outdatedMessage(outdated) };
      return anyOutdated ? { type: "reject", message: OUTDATED_STEP_MESSAGE } : { type: "approve" };
    }),
  };
}

/**
 * The resume input for a resolved batch. Build it here, never with a caller's own `new Command`:
 * under tsx the eval's `.mts` files load `@langchain/langgraph` as ESM while `src/` loads it as
 * CJS, and `createAgent`'s `invoke` checks `instanceof Command`. A foreign Command is merged into
 * state as fresh input, so the graph restarts with the gated call unanswered.
 */
export function toResumeCommand(decisions: Decision[]): Command {
  const resume: HITLResponse = { decisions };
  return new Command({ resume });
}
