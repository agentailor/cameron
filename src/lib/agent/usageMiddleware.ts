import { randomUUID } from "node:crypto";
import { createMiddleware } from "langchain";
import { AIMessage } from "@langchain/core/messages";
import type { ModelRef } from "@/types/model";
import type { RecordUsage } from "@/lib/usage/record";
import { turnIdOf } from "@/lib/usage/usage";

/**
 * Records what each model call used. Innermost, so a step retried for a malformed call counts
 * every attempt: each one was paid for.
 */
export function usageMiddleware(model: ModelRef, record: RecordUsage) {
  return createMiddleware({
    name: "ModelUsage",
    wrapModelCall: async (request, handler) => {
      const reply = await handler(request);
      if (AIMessage.isInstance(reply)) {
        // The id it is saved under, which is how its row is matched to it.
        reply.id ??= randomUUID();
        const threadId = request.runtime?.configurable?.thread_id;
        await record({
          reply,
          model,
          purpose: "agent",
          threadId: typeof threadId === "string" ? threadId : null,
          // The saved messages: a middleware may have added a note to the request's copy.
          messageId: turnIdOf(request.state?.messages ?? request.messages),
        });
      }
      return reply;
    },
  });
}
