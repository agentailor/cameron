import type { Attributes } from "@opentelemetry/api";
import {
  AlwaysOffSampler,
  AlwaysOnSampler,
  ParentBasedSampler,
  type Sampler,
} from "@opentelemetry/sdk-trace";

/** Requests that say nothing about Cameron: the container's health check, every 30 seconds. */
const UNTRACED_PATHS: readonly string[] = ["/api/health"];

/** Next.js puts the request's URL on its request span when it starts it. */
export function isUntracedRequest(attributes: Attributes): boolean {
  const target = attributes["http.target"];
  return typeof target === "string" && UNTRACED_PATHS.includes(target.split("?")[0]);
}

/** Traces everything but health checks; a span inside a request follows that request's decision. */
export function createSampler(): Sampler {
  const on = new AlwaysOnSampler();
  const off = new AlwaysOffSampler();
  return new ParentBasedSampler({
    root: {
      shouldSample: (_context, _traceId, _name, _kind, attributes) =>
        (isUntracedRequest(attributes) ? off : on).shouldSample(),
      toString: () => "ExceptHealthChecks",
    },
  });
}
