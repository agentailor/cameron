import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { ErrorResponse } from "@/lib/api/openapi/common";
import { MAX_RETRIES, TIMEOUT_MINUTES, TaskResponse } from "../schema";

export const UpdateTaskRequest = z
  .object({
    enabled: z.boolean({ error: "enabled must be true or false." }).optional(),
    timeoutMinutes: TIMEOUT_MINUTES,
    maxRetries: MAX_RETRIES,
    emailSummary: z.boolean({ error: "emailSummary must be true or false." }).optional(),
  })
  .openapi("UpdateTaskRequest");

const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

registry.registerPath({
  method: "put",
  path: "/api/tasks/{name}",
  operationId: "updateTask",
  summary: "Update a scheduled task",
  description:
    "Turn it on or off, and/or set (number) or clear (null) its own timeout in minutes and " +
    "retries, and/or whether its summary is emailed. Turning it on starts its clock now: slots " +
    "before that never run.",
  tags: ["Tasks"],
  request: {
    params: z.object({ name: z.string() }),
    body: { content: { "application/json": { schema: UpdateTaskRequest } } },
  },
  responses: {
    200: { description: "The task", ...jsonBody(TaskResponse) },
    400: { description: "Invalid body", ...jsonBody(ErrorResponse) },
    404: { description: "Task not found", ...jsonBody(ErrorResponse) },
    500: { description: "Failed to update task", ...jsonBody(ErrorResponse) },
  },
});

const TaskDeletion = z
  .object({ deleted: z.string(), runs: z.number().int() })
  .openapi("TaskDeletion");
const TaskRefusal = z
  .object({ error: z.string(), message: z.string(), runId: z.string().optional() })
  .openapi("TaskRefusal");

registry.registerPath({
  method: "delete",
  path: "/api/tasks/{name}",
  operationId: "deleteTask",
  summary: "Delete one of your own tasks",
  description:
    "Deletes the task with its runs, their write records and conversations, its setting and " +
    "grants. What its runs wrote to the ledger stays. Built-in tasks can't be deleted; a task " +
    "with a run still running or paused is refused (409, with the run's id).",
  tags: ["Tasks"],
  request: { params: z.object({ name: z.string() }) },
  responses: {
    200: { description: "Deleted", ...jsonBody(TaskDeletion) },
    400: { description: "A built-in task", ...jsonBody(TaskRefusal) },
    404: { description: "Task not found", ...jsonBody(TaskRefusal) },
    409: { description: "A run is still open", ...jsonBody(TaskRefusal) },
    500: { description: "Failed to delete", ...jsonBody(TaskRefusal) },
  },
});
