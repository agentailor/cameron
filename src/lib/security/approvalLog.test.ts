import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkSecurityEvent } from "./events";

const record = vi.hoisted(() => vi.fn());
vi.mock("@/lib/repositories/securityEventRepository", () => ({ record }));

import { actorOf, approvalEvents, logApprovalDecisions } from "./approvalLog";

const ACTOR = { sessionId: "sess-1", ip: null, userAgent: "UA" };
const calls = [
  { name: "log_expense", decision: "allow" as const },
  { name: "notion_create_page", decision: "deny" as const },
];

describe("approvalEvents", () => {
  it("is one event per call: the tool's name and the decision, nothing else", () => {
    const events = approvalEvents(calls, { threadId: "t-1" }, ACTOR);
    expect(events).toEqual([
      {
        kind: "approval_decision",
        detail: { tool: "log_expense", decision: "allow", threadId: "t-1" },
        ...ACTOR,
      },
      {
        kind: "approval_decision",
        detail: { tool: "notion_create_page", decision: "deny", threadId: "t-1" },
        ...ACTOR,
      },
    ]);
    for (const event of events) expect(checkSecurityEvent(event).ok).toBe(true);
  });

  it("marks an approved call the owner also chose to always allow", () => {
    const events = approvalEvents(
      [...calls, { name: "log_expense", decision: "deny" }],
      { runId: "r-1", threadId: "t-1" },
      ACTOR,
      ["log_expense", "notion_create_page"],
    );
    expect(events.map((e) => e.detail)).toEqual([
      { tool: "log_expense", decision: "allow", alwaysAllow: true, runId: "r-1", threadId: "t-1" },
      { tool: "notion_create_page", decision: "deny", runId: "r-1", threadId: "t-1" },
      { tool: "log_expense", decision: "deny", runId: "r-1", threadId: "t-1" },
    ]);
    for (const event of events) expect(checkSecurityEvent(event).ok).toBe(true);
  });
});

describe("approvalEvents with a reason", () => {
  it("flags a denial that came with a reason, without the reason itself", () => {
    const events = approvalEvents(
      [
        { name: "log_expense", decision: "deny", withReason: true },
        { name: "log_expense", decision: "allow", withReason: true },
      ],
      { threadId: "t-1" },
      ACTOR,
    );
    expect(events.map((e) => e.detail)).toEqual([
      { tool: "log_expense", decision: "deny", withReason: true, threadId: "t-1" },
      { tool: "log_expense", decision: "allow", threadId: "t-1" },
    ]);
    for (const event of events) expect(checkSecurityEvent(event).ok).toBe(true);
  });
});

describe("logApprovalDecisions", () => {
  beforeEach(() => record.mockReset());

  it("records every event, and a failure doesn't stop the rest or throw", async () => {
    record.mockRejectedValueOnce(new Error("db down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(logApprovalDecisions(calls, { threadId: "t-1" }, ACTOR)).resolves.toBeUndefined();
    expect(record).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });
});

describe("actorOf", () => {
  it("takes the session from the owner and the address only from a trusted proxy", () => {
    const headers = new Headers({ "user-agent": "UA", "x-forwarded-for": "203.0.113.9" });
    expect(actorOf(headers, { sessionId: "s" })).toEqual({
      sessionId: "s",
      ip: null,
      userAgent: "UA",
    });
    vi.stubEnv("CAMERON_TRUST_PROXY", "true");
    expect(actorOf(headers, { sessionId: null }).ip).toBe("203.0.113.9");
    vi.unstubAllEnvs();
  });
});
