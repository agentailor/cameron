import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { ModelMark } from "@/lib/api/openapi/common";

const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

export const ActivityQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().max(200).optional(),
});

const Write = z
  .object({
    kind: z.literal("write"),
    id: z.string(),
    at: z.string(),
    origin: z.enum(["chat", "task", "email"]),
    tool: z.string(),
    summary: z.string().openapi({ description: "What it did, in plain words, without the amount" }),
    amount: z
      .object({
        value: z.number(),
        currency: z.string(),
        direction: z.enum(["expense", "income"]),
      })
      .nullable()
      .openapi({ description: "Only when the record honestly has one" }),
    allowance: z.enum(["granted", "approved", "ungated"]),
    external: z.boolean().openapi({
      description: "A connected server's tool: it may have changed something or only read it",
    }),
    from: z.object({ label: z.string(), href: z.string().nullable() }),
    undo: z.enum(["available", "undone", "none"]),
    undoneAt: z.string().nullable(),
    model: ModelMark.nullable().openapi({
      description: "The model that asked for the call; null when unknown",
    }),
  })
  .openapi("ActivityWrite");

const Run = z
  .object({
    kind: z.literal("run"),
    id: z.string(),
    at: z.string(),
    source: z.enum(["task", "channel"]),
    title: z.string(),
    status: z.enum(["running", "paused", "done", "failed"]),
    pauseReason: z.string().nullable(),
    error: z.string().nullable(),
    summary: z.string().nullable(),
    href: z.string(),
  })
  .openapi("ActivityRun");

export const ActivityResponse = z
  .object({
    items: z.array(z.discriminatedUnion("kind", [Write, Run])),
    nextCursor: z.string().nullable().openapi({
      description: "Pass back as `cursor` for the next page; null on the last one",
    }),
    timezone: z.string().openapi({ description: "The owner's IANA zone" }),
  })
  .openapi("ActivityPage");

registry.registerPath({
  method: "get",
  path: "/api/activity",
  operationId: "listActivity",
  summary: "Everything Cameron did, newest first",
  description:
    "Writes that succeeded (chat, task runs, email runs) and runs, merged by time and paged by " +
    "a cursor on (time, kind, id). `source` (all, chat, task, email) narrows where it started; " +
    "`changes=true` keeps only Cameron's own writes: no runs, and no connected servers' tools.",
  tags: ["Activity"],
  request: {
    query: z.object({
      source: z.enum(["all", "chat", "task", "email"]).optional(),
      changes: z.enum(["true", "false"]).optional(),
      limit: z.number().int().min(1).max(100).optional(),
      cursor: z.string().optional(),
    }),
  },
  responses: {
    200: { description: "One page", ...jsonBody(ActivityResponse) },
    400: { description: "A malformed cursor or limit" },
  },
});
