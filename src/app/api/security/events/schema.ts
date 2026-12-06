import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { ErrorResponse } from "@/lib/api/openapi/common";

export const QuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursorOccurredAt: z.iso.datetime().optional(),
  cursorId: z.string().min(1).max(128).optional(),
});

const LogRowResponse = z
  .object({
    id: z.string(),
    kind: z.string(),
    occurredAt: z.iso.datetime(),
    text: z.string().openapi({ example: "Approved log_expense" }),
    tone: z.enum(["normal", "bad"]),
    from: z.string().openapi({ example: "Firefox on Windows" }),
  })
  .openapi("SecurityLogRow");

const SecurityLogPage = z
  .object({
    rows: z.array(LogRowResponse),
    nextCursor: z.object({ occurredAt: z.iso.datetime(), id: z.string() }).nullable(),
  })
  .openapi("SecurityLogPage");

registry.registerPath({
  method: "get",
  path: "/api/security/events",
  operationId: "listSecurityEvents",
  summary: "Read the security log",
  description: "Sign-ins and approval decisions in plain words, newest first. Read-only.",
  tags: ["Security"],
  request: { query: QuerySchema },
  responses: {
    200: {
      description: "A page of log rows",
      content: { "application/json": { schema: SecurityLogPage } },
    },
    400: {
      description: "Invalid query",
      content: { "application/json": { schema: ErrorResponse } },
    },
  },
});
