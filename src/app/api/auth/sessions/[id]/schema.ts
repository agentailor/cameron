import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { SuccessResponse } from "@/lib/api/openapi/common";

const AuthError = z
  .object({ error: z.string().openapi({ example: "current_session" }), message: z.string() })
  .openapi("SessionError");
const json = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

registry.registerPath({
  method: "delete",
  path: "/api/auth/sessions/{id}",
  operationId: "signOutSession",
  summary: "Sign another session out",
  description:
    "Ends one of the owner's other active sessions and records `session_revoked`. This session is refused (`current_session`; use sign-out); an unknown, ended or foreign id is `not_found`.",
  tags: ["Security"],
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "The session is ended", ...json(SuccessResponse) },
    400: { description: "That is this session", ...json(AuthError) },
    404: { description: "Not an active session of the owner", ...json(AuthError) },
    409: { description: "Sign-in isn't configured", ...json(AuthError) },
  },
});
