import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { ApprovalDecisions, ElicitationAnswersParam } from "@/app/api/agent/stream/schema";

const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

/** One answer per waiting `ask_owner` question, keyed by interrupt id. Checked against it later. */
const QuestionAnswersParam = z
  .record(
    z.string().min(1),
    z.union([
      z.strictObject({ action: z.literal("answer"), choice: z.string() }),
      z.strictObject({ action: z.literal("answer"), text: z.string() }),
      z.strictObject({ action: z.literal("decline") }),
    ]),
  )
  .refine((a) => Object.keys(a).length > 0, { message: "questions must not be empty" });

/**
 * Approvals, or answers: a run pauses on approvals or on questions (a server's, Cameron's, or
 * both from one step), never approvals and questions together.
 */
export const ResumeRunRequest = z
  .union([
    z.strictObject({
      decisions: ApprovalDecisions,
      alwaysAllow: z.array(z.string().min(1)).max(50).optional(),
    }),
    z
      .strictObject({
        answers: ElicitationAnswersParam.optional(),
        questions: QuestionAnswersParam.optional(),
      })
      .refine((b) => b.answers !== undefined || b.questions !== undefined, {
        message: "send answers, questions, or both",
      }),
  ])
  .openapi("ResumeRunRequest", {
    description:
      "`decisions`: every pending call id to allow or deny, a denial optionally with the " +
      "owner's reason (`ApprovalDecision`). `alwaysAllow`: tools of approved " +
      "calls to grant the task from now on, this run included (a task's runs only). `answers`: every waiting server " +
      "request, by interrupt id then request key. `questions`: every waiting question from " +
      "Cameron, by interrupt id: an option (`choice`), the owner's own `text`, or `decline`. " +
      "A missing, unknown or extra entry is refused and nothing resumes.",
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
