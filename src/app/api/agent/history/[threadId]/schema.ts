import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";

// Projected to the fields the UI renders (see `projectHistory`); `data` varies by message type.
const HistoryMessageData = z
  .object({
    id: z.string().optional(),
    content: z.unknown().optional(),
    tool_calls: z.array(z.unknown()).optional().openapi({ description: "AI messages only" }),
    pendingToolCallIds: z
      .array(z.string())
      .optional()
      .openapi({ description: "Tool calls the approval gate paused" }),
    releaseChange: z
      .object({ askedOn: z.string(), current: z.string() })
      .optional()
      .openapi({ description: "With pendingToolCallIds: the pause was asked on another release" }),
    tool_call_id: z.string().optional().openapi({ description: "Tool messages only" }),
    name: z.string().optional().openapi({ description: "Tool messages only" }),
    status: z.string().optional().openapi({ description: "Tool messages only" }),
    artifact: z.unknown().optional().openapi({ description: "Client-only tool output (charts)" }),
    attachments: z.array(z.unknown()).optional().openapi({ description: "Human messages only" }),
    code: z
      .string()
      .optional()
      .openapi({ description: "Error messages only: why the last run failed" }),
    detail: z.string().optional().openapi({ description: "Error messages only: the raw error" }),
  })
  .openapi("HistoryMessageData");

export const HistoryMessage = z
  .object({
    type: z.enum(["human", "ai", "tool", "error"]),
    data: HistoryMessageData,
  })
  .openapi("HistoryMessage");

registry.registerPath({
  method: "get",
  path: "/api/agent/history/{threadId}",
  operationId: "getThreadHistory",
  summary: "Get thread message history",
  description: "Returns the message history for a thread from LangGraph checkpoints.",
  tags: ["Threads"],
  request: {
    params: z.object({
      threadId: z.string().openapi({ description: "Thread identifier" }),
    }),
  },
  responses: {
    200: {
      description: "Array of messages",
      content: { "application/json": { schema: z.array(HistoryMessage) } },
    },
  },
});
