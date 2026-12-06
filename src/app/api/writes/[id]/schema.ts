import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { SuccessResponse } from "@/lib/api/openapi/common";

const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

registry.registerPath({
  method: "delete",
  path: "/api/writes/{id}",
  operationId: "removeWriteRecord",
  summary: "Remove one record from Activity",
  description:
    "Deletes the record only, never the expense or memory it wrote, so it can no longer be " +
    "undone from the app. An uploaded file only this record named is deleted afterwards.",
  tags: ["Activity"],
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Removed", ...jsonBody(SuccessResponse) },
    404: {
      description: "No such record",
      ...jsonBody(z.object({ error: z.literal("not_found"), message: z.string() })),
    },
    500: { description: "Not removed" },
  },
});
