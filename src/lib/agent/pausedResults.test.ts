import { describe, expect, it } from "vitest";
import { AIMessage, ToolMessage } from "@langchain/core/messages";
import { pausedResultsOf } from "./pausedResults";

const result = (id: string) => new ToolMessage({ tool_call_id: id, content: "{}" });
const paused = ["t1", "__interrupt__", [{ id: "i1", value: {} }]] as const;

describe("pausedResultsOf", () => {
  it("finds the results of the calls that finished beside a question", () => {
    const done = result("w1");
    expect(pausedResultsOf([paused, ["t2", "messages", [done]]])).toEqual([
      { message: done, complete: true },
    ]);
  });

  it("marks a call that also wrote state, which a new message drops", () => {
    const writes = [
      paused,
      ["t2", "messages", [result("l1")]],
      ["t2", "activeTools", ["x"]],
      ["t3", "messages", [result("w1")]],
      ["t3", "branch:to:model_request", null],
    ] as const;
    expect(pausedResultsOf(writes).map((r) => r.complete)).toEqual([false, true]);
  });

  it("reads nothing from a thread that isn't paused, nor a message that is no result", () => {
    expect(pausedResultsOf([["t2", "messages", [result("w1")]]])).toEqual([]);
    expect(pausedResultsOf([paused, ["t2", "messages", [new AIMessage("hi")]]])).toEqual([]);
  });
});
