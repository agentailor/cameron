import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import {
  RunWriteResponse,
  UndoRefusal,
} from "@/app/api/tasks/runs/[id]/writes/[writeId]/undo/schema";

const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

registry.registerPath({
  method: "post",
  path: "/api/writes/{id}/undo",
  operationId: "undoWrite",
  summary: "Undo one recorded write",
  description:
    "The same undo as a run's page, by write id, for any origin (chat, task, email). Deletes " +
    "the row the write created, or puts back the memory a forget deleted, only if nothing " +
    "changed since. Refused, changing nothing, otherwise.",
  tags: ["Tasks"],
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Undone", ...jsonBody(RunWriteResponse) },
    404: { description: "No such write", ...jsonBody(UndoRefusal) },
    409: { description: "Refused; nothing changed", ...jsonBody(UndoRefusal) },
    500: { description: "The undo failed", ...jsonBody(UndoRefusal) },
  },
});
