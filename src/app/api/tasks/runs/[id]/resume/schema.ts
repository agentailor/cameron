import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { ApprovalDecisions, ElicitationAnswersParam } from "@/app/api/agent/stream/schema";

const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

/** Exactly one of the two: a run pauses on approvals or on a server's question, never both. */
export const ResumeRunRequest = z
  .union([
    z.strictObject({ decisions: ApprovalDecisions }),
    z.strictObject({ answers: ElicitationAnswersParam }),
  ])
  .openapi("ResumeRunRequest", {
    description:
      "`decisions`: every pending call id to allow or deny. `answers`: every waiting server " +
      "request, by interrupt id then request key. A missing, unknown or extra entry is refused " +
      "and nothing resumes.",
  });

const ResumeRefusal = z
  .object({
    error: z.enum(["not_found", "not_paused", "already_resuming", "refused", "invalid"]),
    message: z.string(),
  })
  .openapi("ResumeRunRefusal");

registry.registerPath({
  method: "post",
  path: "/api/tasks/runs/{id}/resume",
  operationId: "resumeTaskRun",
  summary: "Resume a paused task run",
  description:
    "Validates the owner's decisions (or answers to a server's question) against what the run " +
    "is paused on, then resumes it on the server and returns at once; the run continues with " +
    "the grants it started with, whether or not the caller stays. Only one resume of a pause " +
    "can start: a second gets 409 `already_resuming`.",
  tags: ["Tasks"],
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { "application/json": { schema: ResumeRunRequest } } },
  },
  responses: {
    202: {
      description: "Resuming; poll GET /api/tasks/runs/{id} for its new state",
      ...jsonBody(z.object({ status: z.literal("running") })),
    },
    400: { description: "Malformed, or refused against the pause", ...jsonBody(ResumeRefusal) },
    404: { description: "Run not found", ...jsonBody(ResumeRefusal) },
    409: { description: "Not paused, or already being resumed", ...jsonBody(ResumeRefusal) },
    500: { description: "Couldn't read the pause", ...jsonBody(ResumeRefusal) },
  },
});
