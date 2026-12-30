import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { MAX_DENY_REASON } from "@/lib/agent/denyReason";

/**
 * One call's decision. The reason's real checks (trimmed, at most MAX_DENY_REASON) are in
 * `resolveDecisions`, so a refusal names the call; the cap here only bounds the input.
 */
const ApprovalDecisionParam = z
  .union([
    z.enum(["allow", "deny"]),
    z.strictObject({ decision: z.literal("deny"), reason: z.string().max(4 * MAX_DENY_REASON) }),
  ])
  .openapi("ApprovalDecision", {
    description:
      '`"allow"`, `"deny"`, or a denial with the owner\'s optional note to the agent: ' +
      `\`{ "decision": "deny", "reason": "…" }\`. The reason is trimmed (blank is no reason), ` +
      `at most ${MAX_DENY_REASON} characters, and refused on an approval.`,
  });

/** One decision per pending tool call, keyed by call id. Carried JSON-encoded in `decisions`. */
export const ApprovalDecisions = z
  .record(z.string().min(1), ApprovalDecisionParam)
  .refine((d) => Object.keys(d).length > 0, { message: "decisions must not be empty" });

/** Tool names to always allow in chat, beside `decisions`. Carried JSON-encoded in `alwaysAllow`. */
export const AlwaysAllowParam = z.array(z.string().min(1)).min(1).max(50);

/** One answer per waiting server request, keyed by interrupt id, then by the server's request key. */
export const ElicitationAnswersParam = z
  .record(
    z.string().min(1),
    z.record(
      z.string().min(1),
      z.object({
        action: z.enum(["accept", "decline", "cancel"]),
        content: z
          .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]))
          .optional(),
      }),
    ),
  )
  .refine((a) => Object.keys(a).length > 0, { message: "answers must not be empty" });

/** One answer per waiting `ask_owner` question, keyed by interrupt id. Checked against it later. */
export const QuestionAnswersParam = z
  .record(
    z.string().min(1),
    z.union([
      z.strictObject({ action: z.literal("answer"), choice: z.string() }),
      z.strictObject({ action: z.literal("answer"), text: z.string() }),
      z.strictObject({ action: z.literal("decline") }),
    ]),
  )
  .refine((a) => Object.keys(a).length > 0, { message: "questions must not be empty" });

const StreamQuery = z.object({
  content: z.string().openapi({ description: "User message text", example: "Hello" }),
  threadId: z.string().optional().openapi({ description: "Thread identifier" }),
  decisions: z
    .string()
    .optional()
    .openapi({
      description:
        "Resume a paused approval batch. JSON object mapping EVERY pending tool call id to " +
        '"allow", "deny", or `{ "decision": "deny", "reason": "…" }` (the owner’s note to the ' +
        `agent, at most ${MAX_DENY_REASON} characters). A missing, unknown or extra id, or a ` +
        "reason on an approval, is refused and nothing resumes.",
      example:
        '{"call_abc":"allow","call_def":{"decision":"deny","reason":"Wrong category, it is Groceries"}}',
    }),
  answers: z
    .string()
    .optional()
    .openapi({
      description:
        "Resume a call a connected server paused with a question (MCP elicitation). JSON object " +
        "mapping EVERY waiting interrupt id to its answers, keyed by the server's request key: " +
        '`{ action: "accept" | "decline" | "cancel", content? }`. Anything unmatched is refused.',
      example:
        '{"int_1":{"approval_choice":{"action":"accept","content":{"approval_choice":"ALLOW_ONCE"}}}}',
    }),
  questions: z
    .string()
    .optional()
    .openapi({
      description:
        "Resume a chat Cameron paused with its own questions (`ask_owner`). JSON object mapping " +
        "EVERY waiting interrupt id to an option (`choice`), the owner's own `text`, or a decline. " +
        "Sent with `answers` when a server's question waits too; never with `decisions`. Anything " +
        "unmatched is refused.",
      example: '{"int_1":{"action":"answer","choice":"CREDIT"}}',
    }),
  tools: z
    .string()
    .optional()
    .openapi({ description: "Comma-separated list of enabled tool names" }),
  attachments: z
    .string()
    .optional()
    .openapi({ description: "JSON-encoded array of FileAttachment objects" }),
});

registry.registerPath({
  method: "get",
  path: "/api/agent/stream",
  operationId: "streamAgentResponse",
  summary: "Stream an agent response (SSE)",
  description:
    "Server-Sent Events stream of incremental AI/tool message chunks from the LangGraph agent.\n\n" +
    "Event format:\n" +
    "- `data: <MessageResponse JSON>` — incremental ai/tool chunks\n" +
    "- `event: accepted` / `data: {}` — the run has started\n" +
    "- `event: refused` / `data: { code, message }` — nothing ran: `thread_busy` (one run per " +
    "thread at a time) or `resume_refused` (the thread isn't waiting on these decisions or answers)\n" +
    "- `event: done` / `data: {}` — completion\n" +
    "- `event: error` / `data: { message, threadId }` — stream error",
  tags: ["Agent"],
  request: { query: StreamQuery },
  responses: {
    200: {
      description: "SSE stream of message chunks",
      content: {
        "text/event-stream": {
          schema: z.string().openapi({ description: "Server-Sent Events stream" }),
        },
      },
    },
  },
});
