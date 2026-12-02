import { describe, expect, it } from "vitest";
import { makeTask } from "@agentailor/agent-tasks/testing";
import { mergeTasks } from "./mergeTasks";

describe("mergeTasks", () => {
  it("lists built-in and own tasks together, sorted, each with its origin", () => {
    const { tasks, skipped } = mergeTasks(
      [makeTask({ name: "weekly-digest" })],
      [makeTask({ name: "monthly-dining" })],
    );
    expect(tasks.map((t) => [t.name, t.origin])).toEqual([
      ["monthly-dining", "own"],
      ["weekly-digest", "built-in"],
    ]);
    expect(skipped).toEqual([]);
  });

  it("keeps the owner's task when a later built-in takes its name", () => {
    const { tasks, skipped } = mergeTasks(
      [makeTask({ name: "weekly-digest", brief: "built-in" })],
      [makeTask({ name: "weekly-digest", brief: "mine" })],
    );
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ origin: "own", brief: "mine" });
    expect(skipped).toEqual(["weekly-digest"]);
  });
});
