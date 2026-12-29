import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { ModelMark } from "@/lib/api/openapi/common";

const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

export const RunWriteResponse = z
  .object({
    id: z.string(),
    tool: z.string(),
    origin: z.enum(["chat", "task", "email"]).openapi({ description: "What started the write" }),
    allowance: z.enum(["granted", "approved", "ungated"]).openapi({
      description:
        "`granted`: ran without asking. `approved`: the owner approved it. " +
        "`ungated`: a tool that never asks (remember, forget)",
    }),
    external: z.boolean().openapi({ description: "A connected server's tool" }),
    summary: z.string().openapi({ description: "What the write did, in plain words" }),
    ok: z.boolean(),
    error: z.string().nullable(),
    at: z.string(),
    undo: z.enum(["available", "undone", "none"]).openapi({
      description: "`none`: Cameron can't undo this tool (every MCP tool)",
    }),
    undoneAt: z.string().nullable(),
    model: ModelMark.nullable().openapi({
      description: "The model that asked for the call; null when unknown",
    }),
    args: z.unknown(),
    result: z.unknown(),
  })
  .openapi("WriteRecord");

export const UndoRefusal = z
  .object({
    error: z.enum([
      "not_found",
      "not_undoable",
      "already_undone",
      "changed",
      "already_deleted",
      "title_taken",
      "already_exists",
      "memory_full",
    ]),
    message: z.string(),
  })
  .openapi("UndoRefusal");

registry.registerPath({
  method: "post",
  path: "/api/tasks/runs/{id}/writes/{writeId}/undo",
  operationId: "undoTaskRunWrite",
  summary: "Undo one write a task run made",
  description:
    "Deletes the row the write created, or puts back the memory a forget deleted, only if " +
    "nothing changed since. Refused, changing nothing, when the row was edited or deleted, " +
    "a memory holds the title now, the write was already undone, or the tool has no undo.",
  tags: ["Tasks"],
  request: { params: z.object({ id: z.string(), writeId: z.string() }) },
  responses: {
    200: { description: "Undone", ...jsonBody(RunWriteResponse) },
    404: { description: "No such write on this run", ...jsonBody(UndoRefusal) },
    409: { description: "Refused; nothing deleted", ...jsonBody(UndoRefusal) },
    500: { description: "The undo failed", ...jsonBody(UndoRefusal) },
  },
});
