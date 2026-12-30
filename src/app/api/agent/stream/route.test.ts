import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { MessageResponse } from "@/types/message";
import { claimThread, isThreadRunning } from "@/lib/chat/runClaims";

const h = vi.hoisted(() => {
  class ResumeRefusedError extends Error {}
  return { ResumeRefusedError, streamResponse: vi.fn(), recordRunError: vi.fn() };
});
vi.mock("@/services/agentService", () => h);
vi.mock("@/lib/repositories/threadRepository", () => ({ getById: async () => null }));
vi.mock("@/lib/security/approvalLog", () => ({ actorOf: () => ({}) }));
vi.mock("@/lib/auth/requireOwner", () => ({
  requireOwner: async () => ({ ok: true, owner: { email: "owner@example.com" } }),
}));

const { GET } = await import("./route");

const open = (params: Record<string, string>) =>
  GET(new NextRequest(`http://x/api/agent/stream?${new URLSearchParams(params)}`));

const reply: MessageResponse = { type: "ai", data: { id: "a1", content: "hi" } };

/** A run that waits until told to go on. */
function heldRun() {
  const gate = Promise.withResolvers<void>();
  h.streamResponse.mockImplementationOnce(async () =>
    (async function* () {
      await gate.promise;
      yield reply;
    })(),
  );
  return gate;
}

beforeEach(() => {
  vi.resetAllMocks();
  h.recordRunError.mockResolvedValue({ code: "unknown", message: "failed", detail: "" });
});

describe("GET /api/agent/stream, one run per thread", () => {
  it("refuses a second message while the first runs, saving nothing", async () => {
    const gate = heldRun();
    const first = await open({ threadId: "t", content: "log 12 lunch" });
    const second = await (await open({ threadId: "t", content: "and 5 coffee" })).text();

    expect(second).toContain("event: refused");
    expect(second).toContain("thread_busy");
    expect(second).not.toContain("event: accepted");
    expect(h.streamResponse).toHaveBeenCalledTimes(1);
    expect(h.recordRunError).not.toHaveBeenCalled();

    gate.resolve();
    const text = await first.text();
    expect(text).toContain("event: accepted");
    expect(text).toContain("event: done");
    expect(isThreadRunning("t")).toBe(false);
  });

  it("lets only one of two approvals sent together resume", async () => {
    const gate = heldRun();
    const decide = (d: string) => open({ threadId: "t", content: "", decisions: `{"c1":"${d}"}` });
    const [approve, deny] = await Promise.all([decide("allow"), decide("deny")]);
    gate.resolve();
    const texts = await Promise.all([approve.text(), deny.text()]);
    expect(h.streamResponse).toHaveBeenCalledTimes(1);
    expect(texts.filter((t) => t.includes("thread_busy"))).toHaveLength(1);
  });

  it("keeps the thread claimed after the tab closes, until the run ends", async () => {
    const gate = heldRun();
    const res = await open({ threadId: "t", content: "hi" });
    await res.body!.cancel();
    expect(isThreadRunning("t")).toBe(true);
    gate.resolve();
    await vi.waitFor(() => expect(isThreadRunning("t")).toBe(false));
  });

  it("reports a late approval as refused, without saving a failure", async () => {
    h.streamResponse.mockRejectedValueOnce(new h.ResumeRefusedError("Nothing is waiting."));
    const text = await (
      await open({ threadId: "t", content: "", decisions: '{"c1":"allow"}' })
    ).text();
    expect(text).toContain("resume_refused");
    expect(text).toContain("Nothing is waiting.");
    expect(h.recordRunError).not.toHaveBeenCalled();
    expect(isThreadRunning("t")).toBe(false);
  });

  it("passes answers to Cameron's questions on, and refuses them beside approvals", async () => {
    const questions = { int_1: { action: "answer", choice: "CREDIT" } };
    heldRun().resolve();
    await (await open({ threadId: "t", content: "", questions: JSON.stringify(questions) })).text();
    expect(h.streamResponse.mock.calls[0][0].opts.questions).toEqual(questions);

    const refused: Record<string, string>[] = [
      { questions: "{}" },
      { questions: "not json" },
      { questions: JSON.stringify(questions), decisions: '{"c1":"allow"}' },
    ];
    for (const params of refused) {
      const text = await (await open({ threadId: "t", content: "", ...params })).text();
      expect(text).toContain("resume_refused");
    }
    expect(h.streamResponse).toHaveBeenCalledTimes(1);
  });

  it("saves a failure before the next run can start, then frees the thread", async () => {
    h.streamResponse.mockRejectedValueOnce(new Error("boom"));
    h.recordRunError.mockImplementationOnce(async () => {
      expect(claimThread("t")).toBeNull();
      return { code: "unknown", message: "failed", detail: "" };
    });
    const text = await (await open({ threadId: "t", content: "hi" })).text();
    expect(text).toContain("event: error");
    // Never started, so the client keeps the typed text.
    expect(text).not.toContain("event: accepted");
    expect(isThreadRunning("t")).toBe(false);
  });
});
