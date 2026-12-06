import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { ErrorResponse } from "@/lib/api/openapi/common";

export const FirstRunResponse = z
  .object({
    step: z.enum(["model", "settings", "done"]).openapi({
      description:
        "The first missing step: no model, then currency or time zone not set by the owner, then done",
    }),
    hasData: z.boolean().openapi({
      description: "Whether there is any transaction or chat yet",
    }),
  })
  .openapi("FirstRun");

registry.registerPath({
  method: "get",
  path: "/api/first-run",
  operationId: "getFirstRun",
  summary: "Which first-run step is next",
  description:
    "Derived from stored data on every call, so a refresh resumes where the owner left off. " +
    "Feeds Home's empty state.",
  tags: ["Settings"],
  responses: {
    200: {
      description: "First run",
      content: { "application/json": { schema: FirstRunResponse } },
    },
    500: {
      description: "Failed to read first run",
      content: { "application/json": { schema: ErrorResponse } },
    },
  },
});
