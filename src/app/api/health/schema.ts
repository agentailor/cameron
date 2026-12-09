import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";

export const HealthResponse = z
  .object({ ok: z.boolean(), version: z.string().openapi({ description: "The release running" }) })
  .openapi("Health");

const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

registry.registerPath({
  method: "get",
  path: "/api/health",
  operationId: "getHealth",
  summary: "Health check",
  description:
    "200 `{ ok: true, version }` when the database answers within 2 seconds, 503 `{ ok: false, version }` otherwise. `version` is the release running. Reveals nothing else.",
  tags: ["Health"],
  responses: {
    200: { description: "Cameron and its database answer", ...jsonBody(HealthResponse) },
    503: { description: "The database does not answer", ...jsonBody(HealthResponse) },
  },
});
