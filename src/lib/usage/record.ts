import * as usageRepo from "@/lib/repositories/modelUsageRepository";
import type { ModelRef } from "@/types/model";
import type { UsageOrigin, UsagePurpose } from "@/types/usage";
import { usageOfReply } from "./usage";

/** One model call that returned. A call that failed reports nothing, so it isn't recorded. */
export interface RecordedReply {
  reply: Parameters<typeof usageOfReply>[0];
  model: ModelRef;
  purpose: UsagePurpose;
  threadId?: string | null;
  /** The owner's message it helped answer. */
  messageId?: string | null;
}

export type RecordUsage = (call: RecordedReply) => Promise<void>;

/** Saves each call's usage for a chat or a run. Never throws: a figure lost must not stop a reply. */
export function createUsageRecorder(context: {
  origin: UsageOrigin;
  runId?: string | null;
  threadId?: string | null;
}): RecordUsage {
  return async ({ reply, model, purpose, threadId, messageId }) => {
    try {
      await usageRepo.record({
        ...usageOfReply(reply),
        origin: context.origin,
        runId: context.runId ?? null,
        threadId: threadId ?? context.threadId ?? null,
        messageId: messageId ?? null,
        replyId: reply.id ?? null,
        purpose,
        provider: model.provider,
        model: model.model,
      });
    } catch (error) {
      console.error("[usage] could not record a model call:", error);
    }
  };
}
