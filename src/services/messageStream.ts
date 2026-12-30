import { ToolMessage } from "@langchain/core/messages";
import type { AIMessageData, MessageResponse, ToolCall, ToolMessageData } from "@/types/message";
import { producesArtifact, resultFromState } from "@/lib/agent/artifactTools";
import { findInvalidCalls, invalidCallNotice } from "@/lib/agent/invalidCallNotice";
import type { PendingElicitation } from "@/lib/mcp/elicitation";
import { OWNER_QUESTION, type PendingQuestion } from "@/lib/questions/ownerQuestion";
import type { ModelRef } from "@/types/model";

/**
 * Turns a LangGraph run's independent projections into the ordered MessageResponse chunks the SSE
 * route forwards.
 *
 * Its own module, and free of I/O, because two contracts live here that nothing else can observe:
 * a tool result must reach the client when it RESOLVES (not when the run ends), and a tool call
 * that was requested but never executed is the only honest signal that the approval gate paused.
 * `agentService.ts` reaches Postgres at module load, so a test importing it cannot stay free.
 */

// Structural view over the `streamEvents(v3)` AgentRunStream — only the projections we forward.
export interface AgentRun {
  messages: AsyncIterable<{
    text: AsyncIterable<string>;
    output: PromiseLike<{
      id?: string;
      tool_calls?: ToolCall[];
      invalid_tool_calls?: unknown[];
      content?: unknown;
    }>;
  }>;
  toolCalls: AsyncIterable<{
    name: string;
    callId: string;
    output: Promise<unknown>;
    status: Promise<string>;
  }>;
  /** State snapshots. The only stream carrying tool artifacts — `toolCalls[].output` is content. */
  values: AsyncIterable<unknown>;
  output: Promise<unknown>;
}

// `run.messages` (token-level AI text) and `run.toolCalls` (tool results) are independent async
// iterables, so we pump both into a shared queue and drain it as MessageResponse chunks until the
// run settles.
/** True when the run's final output says it paused on a question, a server's or Cameron's own. */
export function pausedOnQuestion(output: unknown): boolean {
  const interrupts = (output as { __interrupt__?: { value?: { type?: unknown } }[] } | null)
    ?.__interrupt__;
  return (
    Array.isArray(interrupts) &&
    interrupts.some(
      (i) => i?.value?.type === "mcp_elicitation" || i?.value?.type === OWNER_QUESTION,
    )
  );
}

/** An approved call answered by the resume itself, without running. */
export interface SentBackCall {
  id: string;
  name: string;
  message: string;
}

/** The questions a run is paused on. One step can hold both kinds. */
export interface PendingAsks {
  elicitations: PendingElicitation[];
  questions: PendingQuestion[];
}

export interface StreamOptions {
  /**
   * Their results are in the state, but an earlier run requested the calls, so this one wouldn't
   * send them and an open chat would keep showing "Approved".
   */
  sentBack?: readonly SentBackCall[];
  /**
   * The questions the run is paused on, read from the graph once it settles. A call paused this
   * way also never executed, so without it the call would be reported as awaiting approval.
   */
  readAsks?: () => Promise<PendingAsks>;
  /** The model answering, sent on the run's first agent chunk; the client knows the last one. */
  model?: ModelRef;
}

/** The chunk that tells the client which questions wait, live and in a reloaded history. */
export function asksMarker({ elicitations, questions }: PendingAsks): MessageResponse | null {
  const first = elicitations[0]?.interruptId ?? questions[0]?.interruptId;
  if (!first) return null;
  return {
    type: "ai",
    data: {
      id: `elicit-${first}`,
      content: "",
      ...(elicitations.length > 0 && { pendingElicitations: elicitations }),
      ...(questions.length > 0 && { pendingQuestions: questions }),
    },
  };
}

export function streamMessages(
  run: AgentRun,
  opts: StreamOptions = {},
): AsyncGenerator<MessageResponse, void, unknown> {
  const queue: MessageResponse[] = [];
  let notify: (() => void) | null = null;
  let done = false;
  let failure: unknown = null;

  let unsentModel = opts.model;
  const push = (msg: MessageResponse) => {
    // A question's marker is an `ai` chunk too, but the model hasn't written anything by it.
    const isMarker = "pendingElicitations" in msg.data || "pendingQuestions" in msg.data;
    if (msg.type === "ai" && unsentModel && !isMarker) {
      const { provider, model } = unsentModel;
      msg = { ...msg, data: { ...msg.data, model: { provider, model } } as AIMessageData };
      unsentModel = undefined;
    }
    queue.push(msg);
    notify?.();
  };

  // Every tool call the model asked for, and every one that actually ran. A call that was
  // requested but never executed is one the HITL gate paused — that difference is the ONLY
  // honest signal for "show the approval buttons", and it is not derivable on the client.
  const requestedCalls = new Map<string, { id: string; name: string }>();
  const executedCallIds = new Set<string>();
  // Calls whose result is read from the state instead: the tool threw (the result is the error
  // the middleware returned), or the stream settled the call with no output.
  const failedCalls = new Map<string, string>();

  // A result can reach us twice (execution stream and state), so each is sent once. Sending one
  // also marks its call executed: it has an answer, so it is not awaiting approval.
  const pushResult = (callId: string, data: ToolMessageData) => {
    if (executedCallIds.has(callId)) return;
    executedCallIds.add(callId);
    push({ type: "tool", data });
  };

  for (const { id, name, message } of opts.sentBack ?? []) {
    pushResult(id, { id, tool_call_id: id, name, content: message, status: "error" });
  }

  /**
   * Results a middleware returned itself (an MCP call to a removed server, say) never run the
   * tool node, so they are not on `run.toolCalls`; they are only in the state. Only calls this
   * run requested count — the snapshot also holds the thread's earlier results.
   */
  const pushResultsFrom = (snapshot: unknown) => {
    for (const m of (snapshot as { messages?: unknown[] })?.messages ?? []) {
      if (!ToolMessage.isInstance(m) || !m.tool_call_id) continue;
      const name = requestedCalls.get(m.tool_call_id)?.name ?? failedCalls.get(m.tool_call_id);
      if (!name) continue;
      pushResult(m.tool_call_id, {
        id: m.tool_call_id,
        content: typeof m.content === "string" ? m.content : JSON.stringify(m.content),
        status: m.status ?? "success",
        tool_call_id: m.tool_call_id,
        name: m.name ?? name,
        ...(m.artifact !== undefined ? { artifact: m.artifact } : {}),
      });
    }
  };

  const pumpMessages = async () => {
    let counter = 0;
    for await (const msg of run.messages) {
      // Tokens stream before `.output` resolves; a synthetic id (reused per message) is enough for
      // the frontend to accumulate text by id.
      const id = `ai-${Date.now()}-${counter++}`;
      for await (const token of msg.text) {
        if (token) push({ type: "ai", data: { id, content: token } });
      }
      // Surface tool calls after the text so the approval UI can render Allow/Deny.
      const assembled = await msg.output;
      // A malformed call is never run; say so, or the turn can end with no visible reason.
      const invalid = findInvalidCalls(assembled);
      if (invalid.length > 0) {
        push({ type: "ai", data: { id, content: `\n\n${invalidCallNotice(invalid)}` } });
      }
      if (assembled?.tool_calls && assembled.tool_calls.length > 0) {
        for (const call of assembled.tool_calls) {
          if (call.id) requestedCalls.set(call.id, { id, name: call.name });
        }
        push({ type: "ai", data: { id, content: "", tool_calls: assembled.tool_calls } });
      }
    }
  };

  // Artifacts (e.g. render_chart's rows) reach the client but never the model, and they are not on
  // the toolCalls stream — only on the ToolMessages in state. Collected by call id so
  // pumpToolCalls can attach them.
  const artifacts = new Map<string, unknown>();
  const collectArtifacts = (snapshot: unknown) => {
    for (const m of (snapshot as { messages?: unknown[] })?.messages ?? []) {
      if (!ToolMessage.isInstance(m)) continue;
      if (m.artifact !== undefined && m.tool_call_id) artifacts.set(m.tool_call_id, m.artifact);
    }
  };
  const pumpValues = async () => {
    for await (const snapshot of run.values) {
      collectArtifacts(snapshot);
      pushResultsFrom(snapshot);
    }
  };

  const pumpToolCalls = async () => {
    for await (const call of run.toolCalls) {
      // A tool that threw rejects `output` with its raw error, even when toolFailureMiddleware
      // turned it into a result. Failing the stream on it ended the turn; the result is in the state.
      const settled = call.output.then(
        (output) => ({ ok: true as const, output }),
        () => ({ ok: false as const }),
      );
      const [result, status] = await Promise.all([settled, call.status]);
      if (!result.ok) {
        if (call.callId) failedCalls.set(call.callId, call.name);
        continue;
      }
      const { output } = result;
      // A call still suspended when the run ends (a server question pausing it) is settled with
      // no output. It has no result yet; sending "" would close the call and hide the question.
      // Any real result it has is in the state, which the final pass reads by this name. So is
      // the artifact of a tool in RESULT_FROM_STATE_TOOL_NAMES.
      if (output === undefined || resultFromState(call.name)) {
        if (call.callId) failedCalls.set(call.callId, call.name);
        continue;
      }
      const content = typeof output === "string" ? output : JSON.stringify(output ?? "");
      // Only wait on tools that actually produce an artifact. `undefined` means BOTH "not yet
      // delivered" and "this tool has none", so waiting whenever it is missing parks the pump on
      // `run.output` — i.e. until the whole run ends — for every ordinary tool, which is what
      // pushed every tool result to the end of the turn.
      let artifact = artifacts.get(call.callId);
      if (artifact === undefined && producesArtifact(call.name)) {
        collectArtifacts(await run.output);
        artifact = artifacts.get(call.callId);
      }
      const data = {
        id: call.callId || `tool-${Date.now()}`,
        content,
        status,
        tool_call_id: call.callId,
        name: call.name,
        ...(artifact !== undefined ? { artifact } : {}),
      };
      if (call.callId) pushResult(call.callId, data);
      else push({ type: "tool", data });
    }
  };

  // A requested call that never executed was paused by the approval gate. Re-emit its AI message
  // marked with the pending ids so the client gates on the graph's real state rather than on the
  // message's position in the list.
  const pushPendingApprovals = () => {
    const pendingByMessage = new Map<string, string[]>();
    for (const [callId, { id }] of requestedCalls) {
      if (executedCallIds.has(callId)) continue;
      pendingByMessage.set(id, [...(pendingByMessage.get(id) ?? []), callId]);
    }
    for (const [id, pendingToolCallIds] of pendingByMessage) {
      push({ type: "ai", data: { id, content: "", pendingToolCallIds } });
    }
  };

  // Questions get their own marker chunk: a server question's call may belong to an earlier run's message,
  // and the client collects markers thread-wide, as it does approval ids.
  const pushPendingQuestions = async (output: unknown) => {
    let asks: PendingAsks | undefined;
    try {
      asks = await opts.readAsks?.();
    } catch (error) {
      console.error("[questions] could not read what the run is waiting on:", error);
    }
    const marker = asks && asksMarker(asks);
    // A run pauses on questions or on the approval gate, never both. The run's own output says
    // which, so a failed read above never turns a question into an approval card.
    if (marker) push(marker);
    else if (!pausedOnQuestion(output)) pushPendingApprovals();
  };

  const runPromise = Promise.all([pumpMessages(), pumpValues(), pumpToolCalls(), run.output])
    // A snapshot can arrive before its call is known, so check the final state once more.
    .then(async ([, , , output]) => {
      pushResultsFrom(output);
      await pushPendingQuestions(output);
    })
    .catch((e) => {
      failure = e;
    })
    .finally(() => {
      done = true;
      notify?.();
    });

  async function* generator(): AsyncGenerator<MessageResponse, void, unknown> {
    while (true) {
      while (queue.length > 0) {
        yield queue.shift()!;
      }
      if (done) break;
      await new Promise<void>((resolve) => {
        notify = resolve;
      });
      notify = null;
    }
    while (queue.length > 0) yield queue.shift()!;
    await runPromise;
    if (failure) throw failure;
  }

  return generator();
}
