import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { SuccessResponse } from "@/lib/api/openapi/common";

const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });
const Refusal = z.object({ error: z.string(), message: z.string() }).openapi("RunThreadRefusal");

registry.registerPath({
  method: "delete",
  path: "/api/tasks/runs/{id}/thread",
  operationId: "deleteTaskRunThread",
  summary: "Delete a finished run's transcript",
  description:
    "Deletes the run's thread and its messages. The run's record and its recorded writes stay; " +
    "its report goes with the thread. Refused while the run is running or paused.",
  tags: ["Tasks"],
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Deleted", ...jsonBody(SuccessResponse) },
    404: { description: "Run not found", ...jsonBody(Refusal) },
    409: { description: "No thread, or the run is still open", ...jsonBody(Refusal) },
    500: { description: "Couldn't delete it", ...jsonBody(Refusal) },
  },
});
