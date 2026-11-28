/**
 * Writes SSE frames to a stream whose reader may go away. Once the client disconnects, every
 * write is dropped instead of throwing, so the caller keeps draining the run: it finishes and is
 * recorded whether or not anyone is watching (docs/TASKS.md, "Resuming a paused run").
 */
export interface SseSink {
  /** A `data:` frame; false once the client is gone. */
  send(data: unknown): boolean;
  /** A named event with a JSON payload. */
  event(name: string, data: unknown): boolean;
  /** A comment line, e.g. to establish the stream. */
  comment(text: string): boolean;
  /** Marks the client as gone; called from the stream's `cancel()`. */
  disconnect(): void;
  readonly connected: boolean;
  close(): void;
}

export function createSseSink(controller: ReadableStreamDefaultController<Uint8Array>): SseSink {
  const encoder = new TextEncoder();
  let connected = true;

  const write = (frame: string): boolean => {
    if (!connected) return false;
    try {
      controller.enqueue(encoder.encode(frame));
      return true;
    } catch {
      // The stream closed between the client leaving and cancel() reaching us.
      connected = false;
      return false;
    }
  };

  return {
    send: (data) => write(`data: ${JSON.stringify(data)}\n\n`),
    event: (name, data) => write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`),
    comment: (text) => write(`: ${text}\n\n`),
    disconnect: () => {
      connected = false;
    },
    get connected() {
      return connected;
    },
    close: () => {
      if (!connected) return;
      connected = false;
      try {
        controller.close();
      } catch {
        // Already closed by the client.
      }
    },
  };
}
