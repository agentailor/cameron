import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { ErrorResponse } from "@/lib/api/openapi/common";

const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

/** A server a run paused on as missing access (lib/tasks/missingAccess.ts). */
export const MissingAccessResponse = z
  .object({
    server: z.string().nullable().openapi({ description: "Null when only a tool name is known" }),
    serverId: z.string().nullable(),
    problem: z.enum(["missing", "off", "sign_in"]),
    tool: z.string().optional(),
  })
  .openapi("MissingAccess");

export const HomeRunResponse = z
  .object({
    id: z.string(),
    taskName: z.string(),
    status: z.enum(["running", "paused", "done", "failed"]),
    pauseReason: z.string().nullable(),
    error: z.string().nullable(),
    trigger: z.enum(["schedule", "manual"]),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().nullable(),
    summary: z.string().nullable().openapi({
      description: "The run's last agent message with text, saved when it settled",
    }),
    missingAccess: z.array(MissingAccessResponse).nullable().openapi({
      description: "While paused as missing access: the servers it waits on",
    }),
    writes: z.object({
      written: z.number().int(),
      granted: z.number().int().openapi({ description: "Succeeded writes that ran under a grant" }),
      failed: z.number().int(),
    }),
  })
  .openapi("HomeRun");

export const HomeResponse = z
  .object({
    needsYou: z.array(HomeRunResponse).openapi({ description: "Every paused run, newest first" }),
    recent: z
      .array(HomeRunResponse)
      .openapi({ description: "The latest runs that aren't paused, newest first" }),
    comingUp: z
      .array(z.object({ name: z.string(), description: z.string(), nextRunAt: z.iso.datetime() }))
      .openapi({ description: "Enabled tasks, soonest first" }),
    tasksOff: z.number().int(),
  })
  .openapi("Home");

registry.registerPath({
  method: "get",
  path: "/api/home",
  operationId: "getHome",
  summary: "What needs the owner, recent runs and what's coming up",
  description:
    "Every paused task run, the latest runs that aren't paused with what each wrote, and the " +
    "enabled tasks with their next run. Feeds Home and the header's needs-you count.",
  tags: ["Tasks"],
  responses: {
    200: { description: "Home", ...jsonBody(HomeResponse) },
    500: { description: "Failed to load home", ...jsonBody(ErrorResponse) },
  },
});
