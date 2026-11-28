import { describe, expect, it } from "vitest";
import { createSseSink, type SseSink } from "./sseSink";

function open() {
  let sink!: SseSink;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      sink = createSseSink(controller);
    },
    cancel() {
      sink.disconnect();
    },
  });
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const readAll = async () => {
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text;
      text += decoder.decode(value);
    }
  };
  return { sink, reader, readAll };
}

describe("createSseSink", () => {
  it("writes data frames, named events and comments in SSE format", async () => {
    const { sink, readAll } = open();
    sink.comment("connected");
    sink.send({ type: "ai", id: "1" });
    sink.event("done", {});
    sink.close();
    expect(await readAll()).toBe(
      ': connected\n\ndata: {"type":"ai","id":"1"}\n\nevent: done\ndata: {}\n\n',
    );
  });

  it("drops writes after the client disconnects instead of throwing", async () => {
    const { sink, reader } = open();
    expect(sink.send({ n: 1 })).toBe(true);
    await reader.cancel();
    expect(sink.connected).toBe(false);
    expect(() => sink.send({ n: 2 })).not.toThrow();
    expect(sink.send({ n: 2 })).toBe(false);
    expect(sink.event("error", { code: "x" })).toBe(false);
    expect(() => sink.close()).not.toThrow();
  });

  it("treats a write to an already-closed stream as a disconnect", () => {
    let sink!: SseSink;
    new ReadableStream<Uint8Array>({
      start(controller) {
        sink = createSseSink(controller);
        controller.close();
      },
    });
    expect(sink.send({ n: 1 })).toBe(false);
    expect(sink.connected).toBe(false);
  });
});
