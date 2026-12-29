import { randomUUID } from "node:crypto";
import { HumanMessage } from "@langchain/core/messages";
import { allowedFrom, toStatusWrite } from "@agentailor/agent-tasks";
import type { Channel, HandlerContext, InboundMessage } from "@agentailor/agent-channels";
import { ensureAgent } from "@/lib/agent";
import * as messageRepo from "@/lib/repositories/channelMessageRepository";
import * as taskRepo from "@/lib/repositories/taskRepository";
import * as threadRepo from "@/lib/repositories/threadRepository";
import * as settingRepo from "@/lib/repositories/channelSettingRepository";
import { processAttachmentsForAI } from "@/lib/storage/content";
import { uploadFile } from "@/lib/storage/upload";
import { verifyFileType, type FileTypeError } from "@/lib/storage/fileType";
import { grantsForRun, recordRunModel } from "@/lib/tasks/scheduler";
import { outcomeOf, permanentFailureOf, summaryOf } from "@/lib/tasks/outcome";
import { GenAiTracer } from "@/lib/tracing/genAiTracer";
import { tracingEnabled } from "@/lib/tracing/config";
import { recordRunError } from "@/services/agentService";
import type { FileAttachment } from "@/types/message";
import { EMAIL_CHANNEL } from "@/types/channels";
import { withCurrentDate } from "@/lib/agent/messageContext";
import { ownerTimezone } from "@/lib/config/timezone";
import {
  MAX_EMAIL_ATTACHMENTS,
  attachmentVerdict,
  emailRunText,
  emailThreadTitle,
} from "./inboundMessage";
import { planBusyReply, planUnverifiedNotice } from "./notifications";
import { appUrlOrNull, sendPlanned } from "./notifier";

/**
 * The inbox poller's handler: one email from the owner becomes one email run, on the Cameron
 * thread of its email conversation. The reply is the outbox's job (it reads run state), so a run
 * resumed later in the app replies the same way. SERVER ONLY.
 */

/** The ways a message is turned away without a run. */
export type HandleResult =
  | { run: string }
  | { skipped: "already_handled" }
  | { skipped: "unverified" }
  | { skipped: "thread_busy"; openRun: string };

/** Why an attachment's bytes were refused, in the run's words. */
function contentsReason(error: FileTypeError): string {
  if (error === "empty_file") return "it is empty";
  return "its contents don't match its type";
}

/** Store and refer to the attachments Cameron reads; name the rest. */
async function readAttachments(message: InboundMessage, signal: AbortSignal) {
  const kept: FileAttachment[] = [];
  const skipped: { name: string; reason: string }[] = [];
  for (const attachment of message.attachments) {
    const name = attachment.filename || "attachment";
    const verdict = attachmentVerdict(attachment, message.malware);
    if (!verdict.keep) {
      skipped.push({ name, reason: verdict.reason });
      continue;
    }
    if (kept.length >= MAX_EMAIL_ATTACHMENTS) {
      skipped.push({ name, reason: `only ${MAX_EMAIL_ATTACHMENTS} are read per email` });
      continue;
    }
    const bytes = await attachment.download(signal);
    // Its header's type is a claim, checked against the bytes as a chat upload's is.
    const verified = verifyFileType(bytes, verdict.contentType, name);
    if (!verified.ok) {
      skipped.push({ name, reason: contentsReason(verified.error) });
      continue;
    }
    const key = `${randomUUID()}.${verified.ext}`;
    const url = await uploadFile(Buffer.from(bytes), key, verified.type, name);
    kept.push({ url, key, name, type: verified.type, size: bytes.byteLength });
  }
  return { kept, skipped };
}

export async function handleEmail(
  message: InboundMessage,
  ctx: HandlerContext,
  channel: Channel,
): Promise<HandleResult> {
  // Only a proven sender reaches the agent. An unproven one (the owner's address without a DMARC
  // pass) is never read: the owner gets a notice instead, at most once a day.
  if (message.verdict !== "owner") {
    await sendPlanned(channel, planUnverifiedNotice({ now: new Date(), appUrl: appUrlOrNull() }));
    return { skipped: "unverified" };
  }

  const mapped = await messageRepo.findRunThread(EMAIL_CHANNEL, message.threadId);
  // The owner may have deleted that transcript; the conversation then starts a new thread.
  const existing = mapped && (await threadRepo.getById(mapped)) ? mapped : null;

  // A paused run's thread can't take a new message until the owner settles it in the app.
  const open = existing ? await taskRepo.findOpenRunByThread(existing) : null;
  if (open) {
    const planned = planBusyReply({ messageId: message.id, openRun: open, appUrl: appUrlOrNull() });
    await sendPlanned(channel, planned);
    return { skipped: "thread_busy", openRun: open.id };
  }

  let threadId = existing;
  if (!threadId) {
    threadId = randomUUID();
    await threadRepo.create({
      id: threadId,
      title: emailThreadTitle(message.subject),
      kind: "task",
    });
  }
  await messageRepo.setRunThread(EMAIL_CHANNEL, message.id, threadId);

  const run = await taskRepo.claimChannelRun({
    channel: EMAIL_CHANNEL,
    messageId: message.id,
    threadId,
    startedAt: new Date(),
  });
  if (!run) return { skipped: "already_handled" };

  try {
    const granted = await grantsForRun({ kind: "channel", id: EMAIL_CHANNEL }, run.id);

    const { kept, skipped } = await readAttachments(message, ctx.signal);
    // A reply in a conversation already on its thread: the first frame and the quoted part are there.
    const setting = await settingRepo.get(EMAIL_CHANNEL);
    const framed = emailRunText({
      message,
      granted,
      skipped,
      followUp: existing !== null,
      redaction: { links: setting.redactLinks, emails: setting.redactEmails },
    });
    // As in chat: today's date on the message, not in the system prompt.
    const text = withCurrentDate(framed, { at: new Date(), ...(await ownerTimezone()) });
    // The same shape the chat sends: the text, then a fileKey reference per attachment.
    const content: string | Array<{ type: string; text?: string }> =
      kept.length > 0 ? [{ type: "text", text }, ...(await processAttachmentsForAI(kept))] : text;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const agent: any = await ensureAgent({
      preApprovedTools: granted,
      recordWrites: { origin: "email", runId: run.id, threadId },
    });
    await recordRunModel(run.id);
    await threadRepo.clearRunError(threadId);
    const config = {
      configurable: { thread_id: threadId },
      signal: ctx.signal,
      ...(tracingEnabled() ? { callbacks: [new GenAiTracer()] } : {}),
    };
    await agent.invoke({ messages: [new HumanMessage({ content })] }, config);

    const snapshot = await agent.graph.getState({ configurable: { thread_id: threadId } });
    const outcome = outcomeOf(snapshot);
    await taskRepo.setRunSummary(run.id, summaryOf(snapshot));
    await taskRepo.updateStatus(
      run.id,
      allowedFrom(outcome.status),
      toStatusWrite(outcome, new Date()),
    );
    return { run: run.id };
  } catch (error) {
    const described = await recordRunError(threadId, error);
    const permanent = permanentFailureOf(error);
    const reason = ctx.signal.aborted
      ? "Stopped: it ran past its time limit, or Cameron was shutting down."
      : permanent?.status === "failed"
        ? permanent.error
        : described.message;
    await taskRepo.updateStatus(
      run.id,
      ["running"],
      toStatusWrite({ status: "failed", error: reason }, new Date()),
    );
    throw error;
  }
}

/** A claim the poller settled as interrupted: its run, if it started, failed with it. */
export async function failInterruptedMessage(messageId: string, error: string): Promise<void> {
  const run = await taskRepo.findChannelRun(EMAIL_CHANNEL, messageId);
  if (!run || run.status !== "running") return;
  await taskRepo.updateStatus(
    run.id,
    ["running"],
    toStatusWrite({ status: "failed", error }, new Date()),
  );
}
