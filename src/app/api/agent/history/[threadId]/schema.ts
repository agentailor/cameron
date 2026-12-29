import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { ErrorResponse, ModelMark } from "@/lib/api/openapi/common";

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
    model: ModelMark.optional().openapi({
      description: "AI messages only: the model from this reply on, where it was recorded",
    }),
    tool_call_id: z.string().optional().openapi({ description: "Tool messages only" }),
    name: z.string().optional().openapi({ description: "Tool messages only" }),
    status: z.string().optional().openapi({ description: "Tool messages only" }),
    artifact: z.unknown().optional().openapi({
      description: "Client-only tool output (a chart's rows, the model that read a document)",
    }),
    attachments: z.array(z.unknown()).optional().openapi({ description: "Human messages only" }),
    replacedCallIds: z.array(z.string()).optional().openapi({
      description: "Human messages only: calls waiting for approval that this message replaced",
    }),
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

export const ChatState = z
  .object({
    messages: z.array(HistoryMessage),
    running: z.boolean().openapi({
      description:
        "A run is working on this chat now; anything sent to it is refused until it ends",
    }),
  })
  .openapi("ChatState");

registry.registerPath({
  method: "get",
  path: "/api/agent/history/{threadId}",
  operationId: "getThreadHistory",
  summary: "Get thread message history",
  description: "The messages of a thread, and whether Cameron is working on it now.",
  tags: ["Threads"],
  request: {
    params: z.object({
      threadId: z.string().openapi({ description: "Thread identifier" }),
    }),
  },
  responses: {
    200: {
      description: "The chat's messages and state",
      content: { "application/json": { schema: ChatState } },
    },
    500: {
      description: "The history could not be read",
      content: { "application/json": { schema: ErrorResponse } },
    },
  },
});
