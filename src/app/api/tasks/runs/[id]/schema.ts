import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { ErrorResponse, ModelMark, UsageTotals } from "@/lib/api/openapi/common";
import { HistoryMessage } from "@/app/api/agent/history/[threadId]/schema";
import { TaskRunResponse } from "../../schema";
import { RunWriteResponse } from "./writes/[writeId]/undo/schema";

const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

export const TaskRunDetailResponse = z
  .object({
    run: TaskRunResponse,
    task: z.object({ name: z.string(), description: z.string() }).nullable(),
    grantedTools: z
      .array(z.string())
      .nullable()
      .openapi({
        description:
          "Tools this run may use without asking: fixed when it started, plus any the owner " +
          "chose to always allow while it was paused",
      }),
    models: z.array(ModelMark.omit({ reported: true })).openapi({
      description: "The models it ran on, in order; empty when none was recorded",
    }),
    usage: UsageTotals.nullable().openapi({
      description: "Tokens and cost of the run so far; null before its first model call",
    }),
    alwaysAllowable: z.array(z.string()).openapi({
      description:
        "Tools a paused task run's approval cards may offer to always allow; empty otherwise",
    }),
    summary: z.string().nullable().openapi({
      description: "The run's last agent message with text: its report, or what it stopped on",
    }),
    lastError: z
      .object({
        code: z.string(),
        message: z.string(),
        detail: z.string(),
        at: z.string().optional(),
      })
      .nullable()
      .openapi({ description: "Why the run's last turn failed, as saved on its thread" }),
    messages: z.array(HistoryMessage).openapi({
      description: "The run's thread, with pending approvals and server questions marked",
    }),
    writes: z.array(RunWriteResponse).openapi({
      description: "Every gated call the run made, granted or approved, in the order they ran",
    }),
    threadDeletedAt: z.string().nullable().openapi({
      description: "When the owner deleted the run's transcript; null while it has one",
    }),
  })
  .openapi("TaskRunDetail");

registry.registerPath({
  method: "get",
  path: "/api/tasks/runs/{id}",
  operationId: "getTaskRun",
  summary: "Get one task run",
  description:
    "The run's record: status, timings, grants, its summary and failure, and its thread. A " +
    "paused run's pending approvals and server questions are marked on the messages.",
  tags: ["Tasks"],
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "The run", ...jsonBody(TaskRunDetailResponse) },
    404: { description: "Run not found", ...jsonBody(ErrorResponse) },
    500: { description: "Failed to load the run", ...jsonBody(ErrorResponse) },
  },
});
