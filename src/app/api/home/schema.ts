import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { ErrorResponse } from "@/lib/api/openapi/common";

const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

export const HomeRunResponse = z
  .object({
    id: z.string(),
    taskName: z.string(),
    status: z.enum(["running", "paused", "done", "failed"]),
    pauseReason: z.string().nullable(),
    error: z.string().nullable(),
    source: z.enum(["task", "channel"]).openapi({
      description:
        "What started the run: a task, or a message on a channel (taskName is the channel)",
    }),
    trigger: z.enum(["schedule", "manual", "message"]),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().nullable(),
    summary: z.string().nullable().openapi({
      description: "The run's last agent message with text, saved when it settled",
    }),
    writes: z.object({
      written: z.number().int().openapi({ description: "Cameron's own writes that succeeded" }),
      connected: z.number().int().openapi({
        description: "Calls to connected servers' tools that succeeded; each may only have read",
      }),
      granted: z.number().int().openapi({ description: "Of both, those that ran under a grant" }),
      failed: z.number().int(),
    }),
    amount: z
      .object({ value: z.number(), currency: z.string() })
      .nullable()
      .openapi({
        description:
          "For a paused run: the sum of its pending calls' own amount arguments, only when every " +
          "pending call is an expense write (never income) with an explicit currency, all the same",
      }),
  })
  .openapi("HomeRun");

export const HomeResponse = z
  .object({
    header: z.object({
      greeting: z.string().openapi({ example: "Good morning" }),
      date: z.string().openapi({ example: "Friday 4 December" }),
      nextRun: z.string().nullable().openapi({ example: "Sat 09:00" }),
    }),
    timezone: z.string().openapi({ description: "The owner's zone; times are shown in it" }),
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
