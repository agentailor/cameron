import { z } from "./zod";

// Standard error body used by most routes: `{ error: string }`.
export const ErrorResponse = z
  .object({
    error: z.string().openapi({ example: "Thread not found" }),
  })
  .openapi("ErrorResponse");

// Upload routes return an extra `field` indicating which input failed validation.
export const UploadErrorResponse = z
  .object({
    error: z.string().openapi({ example: "File too large" }),
    field: z.string().openapi({ example: "file" }),
    code: z
      .enum(["unsupported_type", "type_mismatch", "not_text", "empty_file"])
      .optional()
      .openapi({ description: "Why the file's contents were refused (`field: content`)" }),
  })
  .openapi("UploadErrorResponse");

// Simple success acknowledgement: `{ success: true }`.
export const SuccessResponse = z
  .object({
    success: z.literal(true),
  })
  .openapi("SuccessResponse");

export const ModelMark = z
  .object({
    provider: z.string().openapi({ example: "anthropic" }),
    model: z.string().openapi({ description: "As the owner set it" }),
    reported: z
      .string()
      .optional()
      .openapi({ description: "The provider's own name for it, when it gives one" }),
  })
  .openapi("ModelMark");

export const UsageTotals = z
  .object({
    calls: z.number().openapi({ description: "Model calls" }),
    unreported: z.number().openapi({
      description: "Calls whose provider reported no tokens; the token figures leave them out",
    }),
    input: z.number().openapi({ description: "Tokens sent, cached ones included" }),
    cached: z.number().openapi({ description: "The part of `input` read from the cache" }),
    output: z.number(),
    cost: z.number().nullable().openapi({
      description: "US dollars, as the provider reported it; null when none did",
    }),
    costPartial: z.boolean().openapi({
      description: "Only some calls reported a cost, so `cost` is a minimum",
    }),
  })
  .openapi("UsageTotals");
