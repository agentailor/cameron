import { describe, expect, it } from "vitest";
import { toOwnerQuestion, type QuestionInput } from "@/lib/questions/ownerQuestion";
import { readPendingQuestions, resolveQuestionAnswers } from "./ownerQuestionAnswers";

const ask = (question: string, toolCallId?: string) =>
  toOwnerQuestion(
    { question, options: [{ label: "Yes" }, { label: "No" }] } satisfies QuestionInput,
    toolCallId,
  );

describe("readPendingQuestions", () => {
  it("reads owner questions only, with their call ids", () => {
    const pending = readPendingQuestions([
      { id: "i1", value: ask("Languages?", "call-1") },
      { id: "i2", value: { type: "mcp_elicitation", server: "s", tool: "t", requests: {} } },
      { value: ask("No id") },
      { id: "i3", value: ask("Account?") },
    ]);
    expect(pending.map((p) => [p.interruptId, p.toolCallId])).toEqual([
      ["i1", "call-1"],
      ["i3", undefined],
    ]);
  });
});

describe("resolveQuestionAnswers", () => {
  const pending = readPendingQuestions([
    { id: "i1", value: ask("Languages?") },
    { id: "i2", value: ask("Account?") },
  ]);

  it("resumes every question by interrupt id", () => {
    expect(
      resolveQuestionAnswers({
        pending,
        answers: { i1: { action: "answer", choice: "Yes" }, i2: { action: "decline" } },
      }),
    ).toEqual({
      ok: true,
      resume: { i1: { action: "answer", choice: "Yes" }, i2: { action: "decline" } },
    });
  });

  it("refuses when nothing is waiting, an answer is missing, or one is unknown", () => {
    expect(resolveQuestionAnswers({ pending: [], answers: {} }).ok).toBe(false);
    const missing = resolveQuestionAnswers({
      pending,
      answers: { i1: { action: "decline" } },
    });
    expect(missing).toMatchObject({ ok: false, error: expect.stringMatching(/missing: i2/) });
    const unknown = resolveQuestionAnswers({
      pending,
      answers: { i1: { action: "decline" }, i2: { action: "decline" }, i9: { action: "decline" } },
    });
    expect(unknown).toMatchObject({ ok: false, error: expect.stringMatching(/i9/) });
  });

  it("refuses an answer its question doesn't accept, naming the question", () => {
    const result = resolveQuestionAnswers({
      pending,
      answers: { i1: { action: "answer", choice: "Maybe" }, i2: { action: "decline" } },
    });
    expect(result).toMatchObject({
      ok: false,
      error: expect.stringMatching(/"Languages\?".*not one of the options/),
    });
  });
});
