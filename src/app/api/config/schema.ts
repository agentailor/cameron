import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { ErrorResponse } from "@/lib/api/openapi/common";

export const SetConfigRequest = z
  .object({ key: z.string().min(1), value: z.string().min(1) })
  .openapi("SetConfigRequest");

const SettingResponse = z
  .object({
    key: z.string(),
    value: z.string(),
    isSet: z.boolean(),
    fallback: z.string(),
    description: z.string(),
  })
  .openapi("OwnerSetting");

const SetConfigRefusal = z
  .object({
    ok: z.literal(false),
    error: z.enum(["unknown_key", "invalid_value"]),
    message: z.string(),
  })
  .openapi("SetConfigRefusal");

const tags = ["Settings"];
const jsonBody = (schema: z.ZodTypeAny) => ({ content: { "application/json": { schema } } });

registry.registerPath({
  method: "get",
  path: "/api/config",
  operationId: "listOwnerSettings",
  summary: "Read the owner's settings",
  description: "Currency and time zone, each with whether the owner set it or it is a fallback.",
  tags,
  responses: {
    200: {
      description: "Every setting in the catalog",
      ...jsonBody(z.object({ settings: z.array(SettingResponse) })),
    },
    500: { description: "Failed to read settings", ...jsonBody(ErrorResponse) },
  },
});

registry.registerPath({
  method: "put",
  path: "/api/config",
  operationId: "setOwnerSetting",
  summary: "Save one of the owner's settings",
  description:
    "Same closed catalog and validation as the agent's set_config: an unknown key or an invalid value is refused and nothing is written.",
  tags,
  request: { body: { required: true, ...jsonBody(SetConfigRequest) } },
  responses: {
    200: {
      description: "The stored value (normalized)",
      ...jsonBody(z.object({ ok: z.literal(true), key: z.string(), value: z.string() })),
    },
    400: { description: "Refused", ...jsonBody(SetConfigRefusal) },
    500: { description: "Failed to save setting", ...jsonBody(ErrorResponse) },
  },
});
