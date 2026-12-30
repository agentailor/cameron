"use client";

import { useState } from "react";
import type { QuestionCallbacks } from "@/types/message";
import {
  answerProblem,
  MAX_ANSWER_CHARS,
  type OwnerAnswer,
  type PendingQuestion,
} from "@/lib/questions/ownerQuestion";
import { field as inputClass } from "@/components/ui/formStyles";
import {
  ApprovalCard,
  DecisionRecord,
  decisionButton,
  recordLink,
  quietDecisionButton,
} from "@/components/ui/approvalCard";
import { BoldOnlyText } from "@/components/ui/boldOnlyText";

/**
 * Cameron's own question (`ask_owner`), in chat or on a paused task run. Its text can quote an
 * email or a document, so it renders `**bold**` only. Every option is a suggestion: their order is Cameron's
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

  if (recorded) {
    return (
      <DecisionRecord
        ok={recorded.answer.action !== "decline"}
        label={
          recorded.answer.action === "decline"
            ? "Declined"
            : `Answered: ${describeAnswer(recorded.answer)}`
        }
        detail={
          <>
            <BoldOnlyText as="span" text={question.question} className="" /> ·{" "}
            {recorded.sent
              ? "answer sent"
              : callbacks.unanswered === 0
                ? "ready to send"
                : `waiting for ${callbacks.unanswered} more`}
          </>
        }
      >
        {!recorded.sent && !callbacks.busy && (
          <button
            type="button"
            onClick={() => callbacks.onChange(pending.interruptId)}
            aria-label="Change your answer"
            className={recordLink}
          >
            change
          </button>
        )}
      </DecisionRecord>
    );
  }

  const option =
    "bg-decision-surface hover:bg-card has-[:checked]:bg-card has-[:focus-visible]:outline-foreground flex cursor-pointer items-start gap-2.5 rounded-xl px-3.5 py-2.5 outline-offset-2 has-[:checked]:font-medium has-[:focus-visible]:outline-2";

  return (
    <ApprovalCard
      kind="answer"
      title={
        <BoldOnlyText
          as="span"
          text={question.question}
          className="break-words whitespace-pre-wrap"
        />
      }
      detail="Cameron asks · an answer is not an approval"
    >
      {question.why && (
        <BoldOnlyText
          text={question.why}
          className="text-decision-foreground -mt-1.5 text-xs break-words whitespace-pre-wrap"
        />
      )}
      {/* `relative` keeps the hidden legend from stretching the page behind a scrolling chat. */}
      <fieldset className="relative m-0 space-y-1.5 border-0 p-0">
        <legend className="sr-only">{question.question}</legend>
        {question.options.map((o) => (
          <label key={o.label} className={option}>
            <input
              type="radio"
              name={name}
              className="accent-brand-dim mt-0.5 h-4 w-4 focus:outline-none"
              disabled={disabled}
              checked={selected === o.label}
              onChange={() => setSelected(o.label)}
            />
            <span className="min-w-0">
              <span className="text-foreground block text-[13px]">{o.label}</span>
              {o.detail && (
                <span className="text-decision-foreground block text-xs font-normal">
                  {o.detail}
                </span>
              )}
            </span>
          </label>
        ))}
        {question.allowOwnAnswer && (
          <label className={option}>
            <input
              type="radio"
              name={name}
              className="accent-brand-dim mt-0.5 h-4 w-4 focus:outline-none"
              disabled={disabled}
              checked={selected === OWN}
              onChange={() => setSelected(OWN)}
            />
            <span className="min-w-0 flex-1 space-y-1.5">
              <span className="text-foreground block text-[13px]">Your own answer</span>
              {selected === OWN && (
                <textarea
                  className={`${inputClass} min-h-16 resize-y font-normal`}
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

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={disabled} className={decisionButton} onClick={answer}>
          Answer
        </button>
        <button
          type="button"
          disabled={disabled}
          className={quietDecisionButton}
          onClick={() => record({ action: "decline" })}
        >
          Decline
        </button>
      </div>
      {problem && <p className="text-destructive m-0 text-xs">{problem}</p>}
      <p className="text-decision-foreground m-0 text-xs">
        A change Cameron makes after your answer still needs your approval, unless you{" "}
        {callbacks.scope === "chat"
          ? "always allow that tool in chat"
          : "granted that tool to this task"}
        .
      </p>
    </ApprovalCard>
  );
}
