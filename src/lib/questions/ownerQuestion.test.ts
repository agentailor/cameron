import { describe, expect, it } from "vitest";
import {
  answerProblem,
  answerSchemaFor,
  isOwnerQuestion,
  MAX_ANSWER_CHARS,
  MAX_LABEL_CHARS,
  questionProblem,
  toOwnerQuestion,
  type QuestionInput,
} from "./ownerQuestion";

const input: QuestionInput = {
  question: " Which account pays online invoices? ",
  why: "Invoices don't say.",
  options: [{ label: "CREDIT", detail: " Your card " }, { label: "CHECKING" }],
};

describe("questionProblem", () => {
  it("accepts a question with 2 to 4 options", () => {
    expect(questionProblem(input)).toBeNull();
  });

  it("refuses an empty question", () => {
    expect(questionProblem({ ...input, question: "  " })).toMatch(/empty/);
  });

  it("refuses too few or too many options", () => {
    expect(questionProblem({ ...input, options: [{ label: "A" }] })).toMatch(/got 1/);
    const five = ["A", "B", "C", "D", "E"].map((label) => ({ label }));
    expect(questionProblem({ ...input, options: five })).toMatch(/got 5/);
  });

  it("refuses an empty, overlong or repeated label", () => {
    expect(questionProblem({ ...input, options: [{ label: " " }, { label: "B" }] })).toMatch(
      /empty/,
    );
    const long = "x".repeat(MAX_LABEL_CHARS + 1);
    expect(questionProblem({ ...input, options: [{ label: long }, { label: "B" }] })).toMatch(
      /longer/,
    );
    expect(
      questionProblem({ ...input, options: [{ label: "Credit" }, { label: "credit" }] }),
    ).toMatch(/twice/);
  });
});

describe("toOwnerQuestion", () => {
  it("trims, defaults to allowing an own answer, and keeps the call id", () => {
    expect(toOwnerQuestion(input, "call-1")).toEqual({
      type: "owner_question",
      kind: "choice",
      toolCallId: "call-1",
      question: "Which account pays online invoices?",
      why: "Invoices don't say.",
      options: [{ label: "CREDIT", detail: "Your card" }, { label: "CHECKING" }],
      allowOwnAnswer: true,
    });
    expect(isOwnerQuestion(toOwnerQuestion(input))).toBe(true);
  });
});

describe("answerProblem", () => {
  const question = toOwnerQuestion(input);
  const closed = toOwnerQuestion({ ...input, allowOwnAnswer: false });

  it("accepts an option, an own answer, or a decline", () => {
    expect(answerProblem(question, { action: "answer", choice: "CREDIT" })).toBeNull();
    expect(answerProblem(question, { action: "answer", text: "Split it" })).toBeNull();
    expect(answerProblem(question, { action: "decline" })).toBeNull();
  });

  it("refuses a choice that isn't an option", () => {
    expect(answerProblem(question, { action: "answer", choice: "SAVINGS" })).toMatch(
      /not one of the options/,
    );
  });

  it("refuses an own answer when the question doesn't take one", () => {
    expect(answerProblem(closed, { action: "answer", text: "Split it" })).toMatch(/options/);
  });

  it("refuses an empty or overlong own answer", () => {
    expect(answerProblem(question, { action: "answer", text: "  " })).toMatch(/empty/);
    const long = "x".repeat(MAX_ANSWER_CHARS + 1);
    expect(answerProblem(question, { action: "answer", text: long })).toMatch(/longer/);
  });

  it("refuses anything else: both fields, extra keys, no action", () => {
    expect(
      answerProblem(question, { action: "answer", choice: "CREDIT", text: "x" }),
    ).not.toBeNull();
    expect(answerProblem(question, { action: "decline", choice: "CREDIT" })).not.toBeNull();
    expect(answerProblem(question, {})).not.toBeNull();
    expect(answerProblem(question, null)).not.toBeNull();
  });

  it("is the same schema the tool resumes with", () => {
    expect(answerSchemaFor(question).parse({ action: "answer", text: "  Split it " })).toEqual({
      action: "answer",
      text: "Split it",
    });
  });
});
