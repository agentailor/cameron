import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";

const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

export const RunWriteResponse = z
  .object({
    id: z.string(),
    tool: z.string(),
    source: z.enum(["granted", "approved"]).openapi({
      description: "`granted`: ran without asking. `approved`: approved on the run page",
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
    args: z.unknown(),
    result: z.unknown(),
  })
  .openapi("RunWrite");

const UndoRefusal = z
  .object({
    error: z.enum(["not_found", "not_undoable", "already_undone", "changed", "already_deleted"]),
    message: z.string(),
  })
  .openapi("UndoRefusal");

registry.registerPath({
  method: "post",
  path: "/api/tasks/runs/{id}/writes/{writeId}/undo",
  operationId: "undoTaskRunWrite",
  summary: "Undo one write a task run made",
  description:
    "Deletes the row the write created, only if it is unchanged since. Refused, deleting " +
    "nothing, when the row was edited or deleted, the write was already undone, or the tool " +
    "has no undo.",
  tags: ["Tasks"],
  request: { params: z.object({ id: z.string(), writeId: z.string() }) },
  responses: {
    200: { description: "Undone", ...jsonBody(RunWriteResponse) },
    404: { description: "No such write on this run", ...jsonBody(UndoRefusal) },
    409: { description: "Refused; nothing deleted", ...jsonBody(UndoRefusal) },
    500: { description: "The undo failed", ...jsonBody(UndoRefusal) },
  },
});
