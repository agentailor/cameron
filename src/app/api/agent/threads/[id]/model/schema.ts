import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { ErrorResponse } from "@/lib/api/openapi/common";

export const ThreadModel = z
  .object({
    provider: z.string().max(100).openapi({ example: "anthropic" }),
    model: z.string().max(200).openapi({ description: "As the provider spells it" }),
  })
  .openapi("ThreadModel");

export const ThreadModelResponse = z
  .object({
    model: ThreadModel.nullable().openapi({
      description: "The chat's own model; null when it follows the default",
    }),
  })
  .openapi("ThreadModelResponse");

const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });
const params = z.object({ id: z.string() });
const tags = ["Threads"];
const notFound = {
  description: "No such chat (a run's thread isn't one)",
  ...jsonBody(ErrorResponse),
};

registry.registerPath({
  method: "get",
  path: "/api/agent/threads/{id}/model",
  operationId: "getThreadModel",
  summary: "Get a chat's own model",
  tags,
  request: { params },
  responses: {
    200: { description: "The chat's model", ...jsonBody(ThreadModelResponse) },
    404: notFound,
  },
});

registry.registerPath({
  method: "put",
  path: "/api/agent/threads/{id}/model",
  operationId: "setThreadModel",
  summary: "Use a model in one chat",
  description:
    "Applies from the chat's next message. An `openai-compatible` model uses the endpoint saved " +
    "in Settings; a chat can't have its own.",
  tags,
  request: { params, body: jsonBody(ThreadModel) },
  responses: {
    200: { description: "Saved", ...jsonBody(ThreadModelResponse) },
    400: { description: "Not a usable model; nothing saved", ...jsonBody(ErrorResponse) },
    404: notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/agent/threads/{id}/model",
  operationId: "clearThreadModel",
  summary: "Make a chat follow the default model",
  tags,
  request: { params },
  responses: {
    200: { description: "Cleared", ...jsonBody(ThreadModelResponse) },
    404: notFound,
  },
});
