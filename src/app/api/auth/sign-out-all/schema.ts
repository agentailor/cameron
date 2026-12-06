import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";

const json = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });
const AuthError = z
  .object({ error: z.string().openapi({ example: "no_sessions" }), message: z.string() })
  .openapi("SignOutAllError");

registry.registerPath({
  method: "post",
  path: "/api/auth/sign-out-all",
  operationId: "signOutEverywhere",
  summary: "Sign out everywhere",
  description:
    "Ends every active session, this one included, in one transaction; records `sessions_revoked_all` and clears this browser's cookie.",
  tags: ["Security"],
  responses: {
    200: {
      description: "Every session is ended",
      ...json(z.object({ success: z.literal(true), count: z.number().int() })),
    },
    409: { description: "Sign-in isn't configured", ...json(AuthError) },
  },
});
