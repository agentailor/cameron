import type { ContextClearing } from "./contextEditing";
import { DynamicStructuredTool } from "@langchain/core/tools";
import type { WriteOrigin } from "@/types/writeRecord";
import type { DisclosureServer, ResolveMcpTool } from "@agentailor/mcp-disclosure";

export interface AgentConfigOptions {
  model?: string;
  provider?: string; // 'google' | 'openai' etc.
  /** Endpoint for the `openai-compatible` provider; the others resolve their own. */
  baseUrl?: string | null;
  systemPrompt?: string; // system prompt override
  tools?: unknown[]; // tools from registry or direct tool objects
  /**
   * Omit the human-in-the-loop middleware so mutating tools run unattended.
   *
   * FOR THE EVAL HARNESS ONLY, which calls the agent factory directly and has no human to answer
   * an interrupt. It is deliberately NOT reachable from an HTTP request: nothing in the route,
   * the wire protocol, or the UI can set it, because the approval gate is Cameron's first rule.
   * An approval-gate eval case must leave this unset — that is the behavior it grades.
   */
  bypassApprovalForEval?: boolean;
  /**
   * Tools that run without pausing in this agent: the grants of the scheduled task it runs for
   * (docs/TASKS.md). Built-in writes pause anyway. Never set from a request's own input.
   */
  preApprovedTools?: readonly string[];
  /**
   * Record this agent's writes (docs/TASKS.md): who started them, and the run and thread they
   * belong to. Never from a request's input; unset in the eval harness.
   */
  recordWrites?: { origin: WriteOrigin; runId?: string | null; threadId?: string | null };
  /**
   * Calls the owner approved in this resume: recorded as approved even when their tool was
   * just granted ("always allow"). Checked against the pause first; never from a request as is.
   */
  approvedCallIds?: readonly string[];
  /** Offer `ask_owner`: task runs only, for now (docs/TASKS.md). Never from a request's input. */
  askOwner?: boolean;
  /**
   * Offer the task tools (`list_tasks`, `load_task`, `validate_task`, `create_task`, `update_task`): the chat
   * only, where the owner is present. A task or email run never creates tasks.
   */
  ownerTasks?: boolean;
  /**
   * In-process mock MCP servers, used instead of the stored ones. FOR THE EVAL HARNESS ONLY: those
   * cases test whether the model finds and uses capabilities, not MCP plumbing.
   */
  mcpForEval?: { servers: DisclosureServer[]; resolveTool: ResolveMcpTool };
  /**
   * Clear old tool results from long requests, which the app never does (docs/MEMORY.md). FOR THE
   * EVAL HARNESS ONLY, to replay what clearing does to an answer and to compare its wording.
   */
  contextClearingForEval?: ContextClearing & { readDocument?: (description: string) => string };
}

/**
 * JSON Schema keywords that are not supported by Google Gemini's function calling API.
 * These need to be stripped from tool schemas before passing to the LLM.
 */
const UNSUPPORTED_SCHEMA_KEYWORDS = new Set([
  "$schema",
  "$id",
  "$ref",
  "$defs",
  "definitions",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "pattern",
  "minItems",
  "maxItems",
  "uniqueItems",
  "minProperties",
  "maxProperties",
  "additionalProperties",
  "patternProperties",
  "allOf",
  "anyOf",
  "oneOf",
  "not",
  "if",
  "then",
  "else",
  "contentMediaType",
  "contentEncoding",
  "examples",
  "default",
  "const",
  "readOnly",
  "writeOnly",
  "deprecated",
  "title",
  "format", // Gemini doesn't support format validation
]);

/**
 * Normalizes a JSON Schema type field.
 * Gemini requires type to be a string, not an array.
 * For nullable types like ["string", "null"], we extract the non-null type.
 */
function normalizeType(type: unknown): string | undefined {
  if (typeof type === "string") {
    return type;
  }

  if (Array.isArray(type)) {
    // Filter out "null" and take the first remaining type
    const nonNullTypes = type.filter((t) => t !== "null");
    if (nonNullTypes.length > 0) {
      return nonNullTypes[0] as string;
    }
    // If only "null" types, default to "string"
    return "string";
  }

  return undefined;
}

/**
 * Recursively sanitizes a JSON Schema object by removing unsupported keywords
 * and normalizing values for Google Gemini's function calling API.
 */
function sanitizeSchema(schema: unknown): Record<string, unknown> | unknown {
  // Handle non-object values
  if (!schema || typeof schema !== "object") {
    return schema;
  }

  // Handle arrays
  if (Array.isArray(schema)) {
    return schema.map((item) => sanitizeSchema(item));
  }

  const schemaObj = schema as Record<string, unknown>;
  const sanitized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(schemaObj)) {
    // Skip unsupported keywords
    if (UNSUPPORTED_SCHEMA_KEYWORDS.has(key)) {
      continue;
    }

    // Special handling for "type" field - normalize array types to string
    if (key === "type") {
      const normalizedType = normalizeType(value);
      if (normalizedType) {
        sanitized[key] = normalizedType;
      }
      continue;
    }

    // Special handling for "items" - if it's an array, take first element
    // JSON Schema allows items to be an array for tuple validation, but Gemini doesn't support it
    if (key === "items" && Array.isArray(value)) {
      if (value.length > 0) {
        sanitized[key] = sanitizeSchema(value[0]);
      }
      continue;
    }

    // Special handling for "properties" - preserve all property names (they are not schema keywords),
    // but sanitize each property's sub-schema recursively
    if (key === "properties" && value && typeof value === "object" && !Array.isArray(value)) {
      const propsObj = value as Record<string, unknown>;
      const sanitizedProps: Record<string, unknown> = {};
      for (const [propName, propSchema] of Object.entries(propsObj)) {
        sanitizedProps[propName] = sanitizeSchema(propSchema); // sanitize the sub-schema, not the name
      }
      sanitized[key] = sanitizedProps;
      continue;
    }

    // Special handling for "required" - filter out properties that don't exist in "properties"
    if (key === "required" && Array.isArray(value)) {
      const properties = schemaObj["properties"];
      if (properties && typeof properties === "object" && !Array.isArray(properties)) {
        const validProps = Object.keys(properties as Record<string, unknown>);
        const filtered = value.filter(
          (prop) => typeof prop === "string" && validProps.includes(prop),
        );
        if (filtered.length > 0) {
          sanitized[key] = filtered;
        }
      } else {
        sanitized[key] = value;
      }
      continue;
    }

    // Recursively sanitize nested objects and arrays
    if (value && typeof value === "object") {
      sanitized[key] = sanitizeSchema(value);
    } else {
      sanitized[key] = value;
    }
  }

  // Remove empty "properties" object - Gemini rejects tools with no parameters defined
  if (
    "properties" in sanitized &&
    typeof sanitized["properties"] === "object" &&
    sanitized["properties"] !== null &&
    Object.keys(sanitized["properties"] as Record<string, unknown>).length === 0
  ) {
    delete sanitized["properties"];
    delete sanitized["required"]; // required is meaningless without properties
  }

  return sanitized;
}

/** The schemas `sanitizeTool` replaced: the tools are module singletons, rewritten in place. */
const originalSchemas = new WeakMap<object, unknown>();

/** A tool's own schema, whether or not it was sanitized for a provider. */
export function originalSchemaOf(tool: object & { schema?: unknown }): unknown {
  return originalSchemas.has(tool) ? originalSchemas.get(tool) : tool.schema;
}

/**
 * Sanitizes a DynamicStructuredTool's schema to be compatible with Google Gemini.
 * Modifies the tool's schema in place to remove unsupported JSON Schema keywords.
 */
export function sanitizeTool(tool: DynamicStructuredTool): DynamicStructuredTool {
  // Access the schema property and sanitize it
  const originalSchema = tool.schema as Record<string, unknown>;
  // Only the first time: later calls would keep an already sanitized one.
  if (!originalSchemas.has(tool)) originalSchemas.set(tool, originalSchema);
  const sanitizedSchema = sanitizeSchema(originalSchema) as Record<string, unknown>;

  // Update the tool's schema in place (lc_kwargs contains the constructor args)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (tool as any).schema = sanitizedSchema;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if ((tool as any).lc_kwargs?.schema) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (tool as any).lc_kwargs.schema = sanitizedSchema;
  }

  return tool;
}
