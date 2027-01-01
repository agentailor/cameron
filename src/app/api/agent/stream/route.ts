import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { ResumeRefusedError, recordRunError, streamResponse } from "@/services/agentService";
import { THREAD_BUSY, THREAD_BUSY_MESSAGE, claimThread } from "@/lib/chat/runClaims";
import * as threadRepo from "@/lib/repositories/threadRepository";
import type { FileAttachment, DecisionInput } from "@/types/message";
import { createSseSink, type SseSink } from "./sseSink";
import type { ElicitationAnswers } from "@/lib/mcp/elicitation";
import type { QuestionAnswers } from "@/lib/questions/ownerQuestion";
import {
  AlwaysAllowParam,
  ApprovalDecisions,
  ElicitationAnswersParam,
  QuestionAnswersParam,
} from "./schema";
import { requireOwner } from "@/lib/auth/requireOwner";
import { actorOf } from "@/lib/security/approvalLog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * SSE endpoint that streams incremental AI response chunks produced by the LangGraph React agent.
 * Query params:
 *  - content: user message text
 *  - threadId: (currently unused for history; placeholder for future multi-turn support)
 */
export async function GET(req: NextRequest) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { searchParams } = new URL(req.url);
  const userContent = searchParams.get("content") || "";
  const threadId = searchParams.get("threadId") || "unknown";
  const decisionsParam = searchParams.get("decisions");
  const toolsParam = searchParams.get("tools") || "";
  const attachmentsParam = searchParams.get("attachments") || "";

  const tools = toolsParam
    ? toolsParam
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
    : undefined;

  // Parse attachments from JSON
  let attachments: FileAttachment[] | undefined;
  if (attachmentsParam) {
    try {
      attachments = JSON.parse(attachmentsParam);
    } catch (error) {
      console.error("Failed to parse attachments:", error);
    }
  }

  // A malformed decision set is refused inside the stream, so the client sees why.
  let decisions: Record<string, DecisionInput> | undefined;
  let decisionsError: string | undefined;
  if (decisionsParam !== null) {
    let raw: unknown;
    try {
      raw = JSON.parse(decisionsParam);
    } catch {
      raw = undefined;
    }
    const parsed = ApprovalDecisions.safeParse(raw);
    if (parsed.success) decisions = parsed.data;
    else decisionsError = "Invalid approval decisions; nothing was resumed.";
  }

  // Tools to always allow in chat, only meaningful beside decisions; the service checks them.
  let alwaysAllow: string[] | undefined;
  const alwaysAllowParam = searchParams.get("alwaysAllow");
  if (alwaysAllowParam !== null) {
    let raw: unknown;
    try {
      raw = JSON.parse(alwaysAllowParam);
    } catch {
      raw = undefined;
    }
    const parsed = AlwaysAllowParam.safeParse(raw);
    if (parsed.success && decisionsParam !== null) alwaysAllow = parsed.data;
    else decisionsError = "Invalid always-allow request; nothing was resumed.";
  }

  let answers: ElicitationAnswers | undefined;
  const answersParam = searchParams.get("answers");
  if (answersParam !== null) {
    let raw: unknown;
    try {
      raw = JSON.parse(answersParam);
    } catch {
      raw = undefined;
    }
    const parsed = ElicitationAnswersParam.safeParse(raw);
    if (parsed.success && decisionsParam === null) answers = parsed.data;
    else decisionsError = "Invalid answers to the server's request; nothing was resumed.";
  }

  let questions: QuestionAnswers | undefined;
  const questionsParam = searchParams.get("questions");
  if (questionsParam !== null) {
    let raw: unknown;
    try {
      raw = JSON.parse(questionsParam);
    } catch {
      raw = undefined;
    }
    const parsed = QuestionAnswersParam.safeParse(raw);
    if (parsed.success && decisionsParam === null) questions = parsed.data;
    else decisionsError = "Invalid answers to Cameron's questions; nothing was resumed.";
  }

  // A task run's thread is its run's record: it is resumed from the run page, never chatted on.
  if ((await threadRepo.getById(threadId))?.kind === "task") {
    return Response.json(
      { error: "task_thread", message: "This thread belongs to a task run; open its run page." },
      { status: 409 },
    );
  }

  // Thread existence handled in service.

  let sink: SseSink | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const out = createSseSink(controller);
      sink = out;
      out.comment("connected");

      // One run per thread. A refusal is an event, since EventSource can't read a status, and is
      // not saved on the thread: nothing failed.
      const release = claimThread(threadId);
      if (!release) {
        out.event("refused", { code: THREAD_BUSY, message: THREAD_BUSY_MESSAGE });
        out.close();
        return;
      }

      // Drained to the end even after the client leaves, so the run finishes and is recorded.
      (async () => {
        try {
          if (decisionsError) throw new ResumeRefusedError(decisionsError);
          // A resume adds no message of the owner's.
          const messageId = decisions || answers || questions ? undefined : randomUUID();
          const iterable = await streamResponse({
            threadId,
            messageId,
            userText: userContent,
            opts: {
              tools,
              decisions,
              alwaysAllow,
              answers,
              questions,
              attachments,
            },
            actor: actorOf(req.headers, access.owner),
          });
          // The run has started, so the client can let go of the typed text. A failure before this
          // (no model set, the agent can't be built) leaves the message unsaved and in the box.
          out.event("accepted", messageId ? { messageId } : {});
          for await (const chunk of iterable) {
            // Only forward AI/tool chunks; ignore human/system
            if (chunk.type === "ai" || chunk.type === "tool") {
              out.send(chunk);
            }
          }
          // Released before the client hears it is over, so its next message isn't refused.
          release();
          out.event("done", {});
        } catch (err: unknown) {
          if (err instanceof ResumeRefusedError) {
            release();
            out.event("refused", { code: "resume_refused", message: err.message });
            return;
          }
          // Saved on the thread too, so the same explanation is there after a reload.
          const failure = await recordRunError(threadId, err);
          release();
          out.event("error", { ...failure, threadId });
        } finally {
          release();
          out.close();
        }
      })();
    },
    cancel() {
      // A closed tab is not a failed run: stop sending, keep running.
      sink?.disconnect();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
