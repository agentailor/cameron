import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { ErrorResponse, UsageTotals } from "@/lib/api/openapi/common";

export const ThreadUsageResponse = z
  .object({
    context: z.number().nullable().openapi({
      description: "Size of the conversation at the last reply, in tokens; null when not reported",
    }),
    total: UsageTotals,
    turns: z.array(
      UsageTotals.extend({
        messageId: z.string().openapi({ description: "The owner's message this answered" }),
      }),
    ),
  })
  .openapi("ThreadUsage");

const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

registry.registerPath({
  method: "get",
  path: "/api/agent/threads/{id}/usage",
  operationId: "getThreadUsage",
  summary: "Get a chat's tokens and cost",
  description:
    "Turns from before usage was recorded are read from their saved replies, which leave out " +
    "document readings.",
  tags: ["Threads"],
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "The chat's usage", ...jsonBody(ThreadUsageResponse) },
    404: {
      description: "No such chat (a run's thread isn't one)",
      ...jsonBody(ErrorResponse),
    },
    500: { description: "The usage could not be read", ...jsonBody(ErrorResponse) },
  },
});
