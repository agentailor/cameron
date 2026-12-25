import { ROOT_CONTEXT, trace } from "@opentelemetry/api";
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import { describe, expect, it } from "vitest";
import { createSampler } from "./sampler";

function setup() {
  const exporter = new InMemorySpanExporter();
  const provider = new TracerProvider({
    sampler: createSampler(),
    spanProcessors: [new SimpleSpanProcessor({ exporter })],
  });
  const tracer = provider.getTracer("test");
  /** A request span with one span inside it, as Next.js starts them. */
  const request = (target: string) => {
    const parent = tracer.startSpan("GET", { attributes: { "http.target": target } }, ROOT_CONTEXT);
    tracer.startSpan("inner", {}, trace.setSpan(ROOT_CONTEXT, parent)).end();
    parent.end();
  };
  return { exporter, tracer, request };
}

describe("createSampler", () => {
  it("drops a health check and the spans inside it", () => {
    const { exporter, request } = setup();
    request("/api/health");
    request("/api/health?from=compose");
    expect(exporter.getFinishedSpans()).toEqual([]);
  });

  it("keeps other requests, whole", () => {
    const { exporter, request } = setup();
    request("/api/agent/stream?threadId=1");
    request("/api/healthy");
    expect(exporter.getFinishedSpans()).toHaveLength(4);
  });

  it("keeps a span with no request, such as a scheduled run's", () => {
    const { exporter, tracer } = setup();
    tracer.startSpan("invoke_agent cameron", {}, ROOT_CONTEXT).end();
    expect(exporter.getFinishedSpans()).toHaveLength(1);
  });
});
