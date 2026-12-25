import { MemorySaver, StateGraph, Annotation, START, END } from "@langchain/langgraph";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  releaseChangeForApproval,
  releaseChangeOf,
  releaseChangeOnResume,
  stampReleases,
  releaseOf,
} from "./release";
import { CAMERON_RELEASE } from "@/lib/version";

describe("release metadata", () => {
  it("a fresh run stores cameronRelease on its checkpoint", async () => {
    const State = Annotation.Root({ n: Annotation<number>() });
    const checkpointer = stampReleases(new MemorySaver());
    const graph = new StateGraph(State)
      .addNode("step", () => ({ n: 1 }))
      .addEdge(START, "step")
      .addEdge("step", END)
      .compile({ checkpointer });
    await graph.invoke({ n: 0 }, { configurable: { thread_id: "t1" } });
    const tuple = await checkpointer.getTuple({ configurable: { thread_id: "t1" } });
    expect(releaseOf(tuple?.metadata)).toBe(CAMERON_RELEASE);
  });

  it("keeps LangGraph's own metadata beside the release", async () => {
    const State = Annotation.Root({ n: Annotation<number>() });
    const checkpointer = stampReleases(new MemorySaver(), "11.0.0");
    const graph = new StateGraph(State)
      .addNode("step", () => ({ n: 1 }))
      .addEdge(START, "step")
      .addEdge("step", END)
      .compile({ checkpointer });
    const config = { configurable: { thread_id: "t2" } };
    await graph.invoke({ n: 0 }, config);
    const tuple = await checkpointer.getTuple(config);
    expect(releaseOf(tuple?.metadata)).toBe("11.0.0");
    expect(tuple?.metadata).toMatchObject({ source: "loop", step: 1 });
  });

  it("reads nothing from a checkpoint with no release recorded", () => {
    expect(releaseOf({ source: "loop", step: 2 })).toBeNull();
    expect(releaseOf(undefined)).toBeNull();
    expect(releaseOf({ cameronRelease: "" })).toBeNull();
  });
});

describe("releaseChangeOf", () => {
  it("reports a pause from another release", () => {
    expect(releaseChangeOf("11.0.0", "11.0.1")).toEqual({ askedOn: "11.0.0", current: "11.0.1" });
  });
  it("shows nothing for the same release or an unknown one", () => {
    expect(releaseChangeOf("11.0.1", "11.0.1")).toBeNull();
    expect(releaseChangeOf(null, "11.0.1")).toBeNull();
  });
});

describe("releaseChangeOnResume", () => {
  afterEach(() => vi.restoreAllMocks());

  it("logs from -> to and returns both when the checkpoint has another release", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const change = await releaseChangeOnResume("t1", async () => "11.0.0", "11.0.1");
    expect(change).toEqual({ askedOn: "11.0.0", current: "11.0.1" });
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toContain("11.0.1");
    expect(warn.mock.calls[0][0]).toContain("11.0.0");
  });

  it("logs nothing when the release is the same or unknown", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await releaseChangeOnResume("t1", async () => "11.0.1", "11.0.1")).toBeNull();
    expect(await releaseChangeOnResume("t1", async () => null, "11.0.1")).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it("never blocks an answer when the read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const read = async () => {
      throw new Error("db down");
    };
    expect(await releaseChangeOnResume("t1", read, "11.0.1")).toBeNull();
  });
});

describe("releaseChangeForApproval", () => {
  afterEach(() => vi.restoreAllMocks());

  it("returns the change, or null for the same or an unknown release", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const changeFrom = (release: string | null) =>
      releaseChangeForApproval("t1", async () => release, "11.0.1");
    expect(await changeFrom("11.0.0")).toEqual({
      ok: true,
      change: { askedOn: "11.0.0", current: "11.0.1" },
    });
    expect(await changeFrom("11.0.1")).toEqual({ ok: true, change: null });
    expect(await changeFrom(null)).toEqual({ ok: true, change: null });
  });

  it("refuses when the read fails, so nothing runs unchecked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const read = async () => {
      throw new Error("db down");
    };
    expect(await releaseChangeForApproval("t1", read, "11.0.1")).toMatchObject({
      ok: false,
      error: expect.stringContaining("Nothing was resumed"),
    });
  });
});
