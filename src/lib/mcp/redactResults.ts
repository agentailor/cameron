import { ToolMessage } from "@langchain/core/messages";
import type { StructuredToolInterface } from "@langchain/core/tools";
import { redactDeep, redactsAnything, type Redaction } from "@/lib/privacy/redact";

/**
 * A connected server's tool whose results are redacted per the owner's setting for that server,
 * before the model reads them. Applied where the app resolves a tool for a call (`pool.ts`), so
 * the disclosure package knows nothing about it. See docs/PRIVACY.md.
 */
export function redactingTool(
  tool: StructuredToolInterface,
  redaction: Redaction,
): StructuredToolInterface {
  if (!redactsAnything(redaction)) return tool;
  return new Proxy(tool, {
    get(target, prop) {
      if (prop === "invoke") {
        return async (input: unknown, config?: unknown) =>
          redactResult(await target.invoke(input as never, config as never), redaction);
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** A ToolMessage keeps its id and status: only its content and artifact change. */
export function redactResult<T>(output: T, redaction: Redaction): T {
  if (ToolMessage.isInstance(output)) {
    output.content = redactDeep(output.content, redaction);
    if (output.artifact !== undefined) output.artifact = redactDeep(output.artifact, redaction);
    return output;
  }
  return redactDeep(output, redaction);
}
