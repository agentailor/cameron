import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";

const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

export const TaskDefinitionResponse = z
  .object({
    name: z.string(),
    description: z.string(),
    schedule: z.string(),
    timezone: z.string().nullable().openapi({ description: "Null: the owner's" }),
    tools: z.array(z.string()),
    brief: z.string(),
    version: z
      .string()
      .openapi({ description: "Send back with an edit; a changed task is refused" }),
  })
  .openapi("TaskDefinition");

/** The page edits the text only; the schedule, time zone and tools are changed in chat. */
export const EditTaskTextRequest = z
  .strictObject({
    description: z.string(),
    brief: z.string(),
    version: z.string().min(1),
  })
  .openapi("EditTaskTextRequest");

const Refusal = z
  .object({
    error: z.string(),
    message: z.string(),
    problems: z.array(z.object({ field: z.string(), message: z.string() })).optional(),
  })
  .openapi("TaskEditRefusal");

registry.registerPath({
  method: "get",
  path: "/api/tasks/{name}/definition",
  operationId: "getTaskDefinition",
  summary: "Read one of your own tasks in full",
  tags: ["Tasks"],
  request: { params: z.object({ name: z.string() }) },
  responses: {
    200: { description: "The task", ...jsonBody(TaskDefinitionResponse) },
    404: { description: "Not one of your own tasks", ...jsonBody(Refusal) },
  },
});

registry.registerPath({
  method: "put",
  path: "/api/tasks/{name}/definition",
  operationId: "editTaskText",
  summary: "Change one of your own tasks' description and brief",
  description:
    "The schedule, time zone and tools are changed in chat. Checked by the same rules as a " +
    "change from chat, and like one it removes the task's grants. Refused if the task changed " +
    "since `version` was read.",
  tags: ["Tasks"],
  request: {
    params: z.object({ name: z.string() }),
    body: { content: { "application/json": { schema: EditTaskTextRequest } } },
  },
  responses: {
    200: {
      description: "Changed",
      ...jsonBody(z.object({ name: z.string(), removedGrants: z.array(z.string()) })),
    },
    400: { description: "Invalid, or a built-in task", ...jsonBody(Refusal) },
    404: { description: "Task not found", ...jsonBody(Refusal) },
    409: { description: "Changed since it was read", ...jsonBody(Refusal) },
  },
});
