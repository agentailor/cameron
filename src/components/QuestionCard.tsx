"use client";

import { useState } from "react";
import { CircleHelp } from "lucide-react";
import type { QuestionCallbacks } from "@/types/message";
import {
  answerProblem,
  MAX_ANSWER_CHARS,
  type OwnerAnswer,
  type PendingQuestion,
} from "@/lib/questions/ownerQuestion";
import { field as inputClass, primaryButton } from "@/components/ui/formStyles";
import { ApprovalCard } from "@/components/ui/approvalCard";
import { BoldOnlyText } from "@/components/ui/boldOnlyText";

/**
 * Cameron's own question (`ask_owner`) on a paused task run. Its text can quote an email the run
 * read, so it renders `**bold**` only. Every option is a suggestion: their order is Cameron's
 * best guess first, and there is no "suggested" tag.
 */

const OWN = "__own__";

/** How a recorded answer reads back on the card and in the transcript. */
export function describeAnswer(answer: OwnerAnswer): string {
  if (answer.action === "decline") return "Declined";
  return "choice" in answer ? answer.choice : `“${answer.text}”`;
}

export function QuestionCard({
  pending,
  callbacks,
}: {
  pending: PendingQuestion;
  callbacks: QuestionCallbacks;
}) {
  const { question } = pending;
  const [selected, setSelected] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const recorded = callbacks.answered[pending.interruptId];
  const disabled = !!recorded || callbacks.busy;
  const name = `question-${pending.interruptId}`;

  const record = (answer: OwnerAnswer) => {
    const p = answerProblem(question, answer);
    if (p) return setProblem(p);
    setProblem(null);
    callbacks.onAnswer(pending.interruptId, answer);
  };
  const answer = () => {
    if (selected === null) return setProblem("pick an answer, or decline");
    record(selected === OWN ? { action: "answer", text } : { action: "answer", choice: selected });
  };

  return (
    <ApprovalCard icon={CircleHelp} label="QUESTION" tag="from Cameron">
      <div className="space-y-3.5 px-4 py-4">
        <BoldOnlyText
          text={question.question}
          className="text-foreground text-sm font-medium break-words whitespace-pre-wrap"
        />
        {question.why && (
          <BoldOnlyText
            text={question.why}
            className="text-muted-foreground -mt-2 text-xs break-words whitespace-pre-wrap"
          />
        )}

        {recorded ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-foreground text-sm">{describeAnswer(recorded.answer)}</span>
            <span className="text-muted-foreground font-mono text-[11px]">
              {recorded.sent
                ? "answer sent"
                : callbacks.unanswered === 0
                  ? "answer recorded · ready to send"
                  : `answer recorded · waiting for ${callbacks.unanswered} more`}
            </span>
            {!recorded.sent && !callbacks.busy && (
              <button
                type="button"
                onClick={() => callbacks.onChange(pending.interruptId)}
                className="text-muted-foreground hover:text-foreground cursor-pointer font-mono text-[11px] underline underline-offset-2"
              >
                change
              </button>
            )}
          </div>
        ) : (
          <>
            <fieldset className="m-0 space-y-1.5 border-0 p-0">
              <legend className="sr-only">{question.question}</legend>
              {question.options.map((o) => (
                <label
                  key={o.label}
                  className="border-border hover:bg-accent/40 has-[:checked]:border-brand flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2"
                >
                  <input
                    type="radio"
                    name={name}
                    className="mt-1"
                    disabled={disabled}
                    checked={selected === o.label}
                    onChange={() => setSelected(o.label)}
                  />
                  <span className="min-w-0">
                    <span className="text-foreground block text-sm">{o.label}</span>
                    {o.detail && (
                      <span className="text-muted-foreground block text-xs">{o.detail}</span>
                    )}
                  </span>
                </label>
              ))}
              {question.allowOwnAnswer && (
                <label className="border-border hover:bg-accent/40 has-[:checked]:border-brand flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2">
                  <input
                    type="radio"
                    name={name}
                    className="mt-1"
                    disabled={disabled}
                    checked={selected === OWN}
                    onChange={() => setSelected(OWN)}
                  />
                  <span className="min-w-0 flex-1 space-y-1.5">
                    <span className="text-foreground block text-sm">Your own answer</span>
                    {selected === OWN && (
                      <textarea
                        className={`${inputClass} min-h-16 resize-y`}
                        value={text}
                        maxLength={MAX_ANSWER_CHARS}
                        disabled={disabled}
                        onChange={(e) => setText(e.target.value)}
                        aria-label="Your own answer"
                      />
                    )}
                  </span>
                </label>
              )}
            </fieldset>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={disabled}
                className={`${primaryButton} text-xs`}
                onClick={answer}
              >
                Answer
              </button>
              <button
                type="button"
                disabled={disabled}
                className="text-muted-foreground hover:text-foreground cursor-pointer font-mono text-[11px] underline underline-offset-2"
                onClick={() => record({ action: "decline" })}
              >
                decline
              </button>
            </div>
          </>
        )}
        {problem && <p className="text-destructive m-0 text-xs">{problem}</p>}
        <p className="text-muted-foreground m-0 text-[11px]">
          An answer is not an approval: a change Cameron makes after it still needs yours, unless
          you granted that tool to this task.
        </p>
      </div>
    </ApprovalCard>
  );
}
