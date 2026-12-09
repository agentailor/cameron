import { afterEach, describe, expect, it, vi } from "vitest";
import { createSseSink, type SseSink } from "./sseSink";

const PING = ": ping\n\n";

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

  describe("heartbeat", () => {
    afterEach(() => vi.useRealTimers());

    function ping() {
      vi.useFakeTimers();
      const writes: string[] = [];
      const decoder = new TextDecoder();
      const controller = {
        enqueue: (v: Uint8Array) => writes.push(decoder.decode(v)),
        close: () => {},
      } as unknown as ReadableStreamDefaultController<Uint8Array>;
      const sink = createSseSink(controller);
      return { sink, writes };
    }

    it("pings every 15 s while connected", () => {
      const { writes } = ping();
      vi.advanceTimersByTime(14_999);
      expect(writes).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(writes).toEqual([PING]);
      vi.advanceTimersByTime(30_000);
      expect(writes).toHaveLength(3);
    });

    it("honors an injected interval", () => {
      vi.useFakeTimers();
      const writes: string[] = [];
      createSseSink({ enqueue: (v: Uint8Array) => writes.push(String(v.length)) } as never, {
        heartbeatMs: 100,
      });
      vi.advanceTimersByTime(250);
      expect(writes).toHaveLength(2);
    });

    it("stops on disconnect", () => {
      const { sink, writes } = ping();
      sink.disconnect();
      vi.advanceTimersByTime(60_000);
      expect(writes).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("stops on close", () => {
      const { sink, writes } = ping();
      sink.close();
      vi.advanceTimersByTime(60_000);
      expect(writes).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("stops when a write fails because the stream closed", () => {
      vi.useFakeTimers();
      const sink = createSseSink({
        enqueue: () => {
          throw new TypeError("closed");
        },
      } as never);
      vi.advanceTimersByTime(15_000);
      expect(sink.connected).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
