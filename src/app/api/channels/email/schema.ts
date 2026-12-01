import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { ErrorResponse } from "@/lib/api/openapi/common";
import { GrantsResponse, SetGrantsRequest } from "@/app/api/tasks/[name]/grants/schema";

export const EmailSettingsResponse = z
  .object({
    enabled: z.boolean(),
    enabledAt: z.iso.datetime().nullable(),
    ownerAddresses: z.array(z.string()).openapi({
      description: "The owner's addresses; the first is where Cameron writes.",
    }),
    channelAddress: z.string().nullable(),
    notifyNeedsYou: z.boolean(),
    notifyFailed: z.boolean(),
    includeFigures: z.boolean(),
    redactLinks: z.boolean().openapi({ description: "Links in inbound mail are removed." }),
    redactEmails: z
      .boolean()
      .openapi({ description: "Email addresses in inbound mail are removed." }),
    apiKeyEnv: z.string().openapi({ description: "The variable the key is read from." }),
    apiKeySet: z.boolean().openapi({ description: "Whether it is set. The value is never sent." }),
  })
  .openapi("EmailSettings");

export const EmailSettingsRequest = z
  .object({
    ownerAddresses: z
      .union([z.array(z.string()), z.string()])
      .optional()
      .openapi({ description: "A list, or one string separated by commas or new lines." }),
    channelAddress: z.string().nullable().optional(),
    notifyNeedsYou: z.boolean().optional(),
    notifyFailed: z.boolean().optional(),
    includeFigures: z.boolean().optional(),
    redactLinks: z.boolean().optional(),
    redactEmails: z.boolean().optional(),
  })
  .openapi("EmailSettingsRequest");

export const EmailCheckResponse = z
  .object({
    ok: z.boolean(),
    problem: z.string().optional(),
    message: z.string().optional(),
    inbox: z.object({ emailAddress: z.string(), fromName: z.string().nullable() }).optional(),
  })
  .openapi("EmailCheck");

export const EmailEnabledRequest = z
  .object({ enabled: z.boolean() })
  .openapi("EmailEnabledRequest");

const tags = ["Email"];
const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

registry.registerPath({
  method: "get",
  path: "/api/channels/email",
  operationId: "getEmailSettings",
  summary: "Email settings",
  description: "What the owner set for email, and whether the API key variable is set.",
  tags,
  responses: {
    200: { description: "Settings", ...jsonBody(EmailSettingsResponse) },
    500: { description: "Failed to read settings", ...jsonBody(ErrorResponse) },
  },
});

registry.registerPath({
  method: "put",
  path: "/api/channels/email",
  operationId: "saveEmailSettings",
  summary: "Save email settings",
  description:
    "Both addresses must be one plain address each, and differ. While email is on, a new " +
    "Cameron address must pass the check, and neither address can be cleared.",
  tags,
  request: { body: jsonBody(EmailSettingsRequest) },
  responses: {
    200: { description: "Saved", ...jsonBody(EmailSettingsResponse) },
    400: { description: "Invalid field", ...jsonBody(ErrorResponse) },
    409: { description: "Refused while email is on", ...jsonBody(EmailCheckResponse) },
  },
});

registry.registerPath({
  method: "post",
  path: "/api/channels/email/check",
  operationId: "checkEmail",
  summary: "Check the email setup",
  description: "The API key is set, it can read Cameron's inbox, and the inbox's own agent is off.",
  tags,
  responses: { 200: { description: "Result", ...jsonBody(EmailCheckResponse) } },
});

registry.registerPath({
  method: "put",
  path: "/api/channels/email/enabled",
  operationId: "setEmailEnabled",
  summary: "Turn email on or off",
  description:
    "Turning it on needs both addresses and a passing check, and starts its clock: mail " +
    "received before then is never read.",
  tags,
  request: { body: jsonBody(EmailEnabledRequest) },
  responses: {
    200: { description: "Updated", ...jsonBody(EmailSettingsResponse) },
    400: { description: "Invalid body", ...jsonBody(ErrorResponse) },
    409: { description: "Can't turn on yet", ...jsonBody(EmailCheckResponse) },
  },
});

export const TestEmailResponse = z
  .object({
    ok: z.boolean(),
    to: z.string().optional(),
    problem: z.string().optional(),
    message: z.string().optional(),
  })
  .openapi("TestEmail");

registry.registerPath({
  method: "post",
  path: "/api/channels/email/test",
  operationId: "sendTestEmail",
  summary: "Send a test email",
  description: "Sends a test message to the owner's address, whether email is on or off.",
  tags,
  responses: {
    200: { description: "Sent", ...jsonBody(TestEmailResponse) },
    409: { description: "Not set up, or the send failed", ...jsonBody(TestEmailResponse) },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/channels/email/grants",
  operationId: "getEmailGrants",
  summary: "What email may do without asking",
  description: "Cameron's own writes, and which are granted to email. Never a server's tools.",
  tags,
  responses: { 200: { description: "The grants", ...jsonBody(GrantsResponse) } },
});

registry.registerPath({
  method: "put",
  path: "/api/channels/email/grants",
  operationId: "setEmailGrants",
  summary: "Set what email may do without asking",
  description:
    "Replaces email's grants. Only Cameron's own writes, never delete_transaction. Applies from " +
    "the next message.",
  tags,
  request: { body: jsonBody(SetGrantsRequest) },
  responses: {
    200: { description: "The grants", ...jsonBody(GrantsResponse) },
    400: { description: "A tool can't be granted", ...jsonBody(ErrorResponse) },
  },
});
