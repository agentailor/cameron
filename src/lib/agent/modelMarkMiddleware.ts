import { createMiddleware } from "langchain";
import { AIMessage } from "@langchain/core/messages";
import type { ModelRef } from "@/types/model";
import { MODEL_MARK_KEY, isNewMark, lastModelMark, reportedModelOf } from "./modelMark";

/**
 * Saves the model on a reply when it isn't the one of the last mark (modelMark.ts). Outside every
 * middleware that can replace the reply, so it marks the one that is saved.
 */
export function modelMarkMiddleware({ provider, model }: ModelRef) {
  return createMiddleware({
    name: "ModelMark",
    wrapModelCall: async (request, handler) => {
      const response = await handler(request);
      if (!AIMessage.isInstance(response)) return response;
      const reported = reportedModelOf(response.response_metadata);
      const mark = { provider, model, ...(reported ? { reported } : {}) };
      // The saved messages: a middleware may have changed the request's copy.
      if (isNewMark(lastModelMark(request.state?.messages ?? request.messages), mark)) {
        response.additional_kwargs = { ...response.additional_kwargs, [MODEL_MARK_KEY]: mark };
      }
      return response;
    },
  });
}
