import { describe, expect, it } from "vitest";
import { OUTDATED_STEP_MESSAGE, outdatedMessage } from "./approvalDecisions";
import { summarizeResult } from "./toolSummary";

describe("summarizeResult", () => {
  it("says an approved call that was sent back didn't run", () => {
    expect(summarizeResult(outdatedMessage("it changed"), "log_expense")).toBe("not run");
    expect(summarizeResult(OUTDATED_STEP_MESSAGE, "log_expense")).toBe("not run");
  });

  it("says nothing about other text", () => {
    expect(summarizeResult("Some text", "log_expense")).toBeNull();
  });
});
