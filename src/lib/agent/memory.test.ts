import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as string[]);

vi.mock("@langchain/langgraph-checkpoint-postgres", () => ({
  PostgresSaver: class {
    async setup() {
      await Promise.resolve();
      calls.push("setup");
    }
    async get() {
      calls.push("read");
      return undefined;
    }
    async getTuple() {
      calls.push("read");
      return undefined;
    }
    async put() {}
    async deleteThread() {
      calls.push("delete");
    }
  },
}));

// A checkpointer upgrade can add a column its reads select, and only setup() adds it. A read that
// skips setup fails on the first page opened after the upgrade.
describe("checkpoint access runs setup first", () => {
  beforeEach(() => {
    calls.length = 0;
    vi.resetModules(); // setup runs once per process
  });

  it.each([
    "getHistory",
    "getPendingInterrupts",
    "getPausedResults",
    "getCheckpointRelease",
    "threadStateText",
    "deleteThreadCheckpoints",
  ] as const)("%s", async (name) => {
    const memory = await import("./memory");
    await memory[name]("t1");
    expect(calls).toEqual(["setup", name === "deleteThreadCheckpoints" ? "delete" : "read"]);
  });
});
