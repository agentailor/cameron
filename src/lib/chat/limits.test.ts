import { expect, it } from "vitest";
import type { MessageResponse } from "@/types/message";
import { countMessages, gaugeLevel } from "./limits";

it.each([
  [0, "low"],
  [149, "low"],
  [150, "medium"],
  [239, "medium"],
  [240, "high"],
  [420, "high"],
])("%i messages of 300 is %s", (count, level) => expect(gaugeLevel(count, 300)).toBe(level));

it("counts tool results, but not a failure or a waiting question's marker", () => {
  const messages = [
    { type: "human", data: { id: "1", content: "hi" } },
    { type: "ai", data: { id: "2", content: "", tool_calls: [] } },
    { type: "tool", data: { id: "3", content: "{}" } },
    { type: "ai", data: { id: "elicit-4", content: "", pendingQuestions: [] } },
    { type: "error", data: { id: "5", content: "failed" } },
  ] as unknown as MessageResponse[];
  expect(countMessages(messages)).toBe(3);
});
