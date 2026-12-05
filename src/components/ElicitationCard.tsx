"use client";

import { useState } from "react";
import { ExternalLink } from "lucide-react";
import type { ElicitationCallbacks } from "@/types/message";
import {
  answerProblem,
  fieldKind,
  formContent,
  initialFieldValue,
  isUrlRequest,
  type ElicitationAnswer,
  type ElicitationProperty,
  type ElicitationRequest,
  type ElicitationValue,
  type FormRequest,
  type PendingElicitation,
} from "@/lib/mcp/elicitation";
import { field as inputClass } from "@/components/ui/formStyles";
import {
  ApprovalCard,
  DecisionRecord,
  decisionButton,
  decisionField,
  decisionLink,
  quietDecisionButton,
} from "@/components/ui/approvalCard";
import { BoldOnlyText } from "@/components/ui/boldOnlyText";

/**
 * A connected server's question in the middle of a tool call (MCP elicitation). The call already
 * passed Cameron's approval; this one is the server's own, so the card says whose it is.
 * Its message is the server's text and may quote untrusted content (an email subject, say), so
 * only `**bold**` is rendered — never links, images or HTML.
 */

/** A form whose only field is one choice: each choice is a button that answers at once. */
function singleChoice(request: FormRequest) {
  const entries = Object.entries(request.requestedSchema.properties ?? {});
  if (entries.length !== 1) return null;
  const [key, property] = entries[0];
  const field = fieldKind(property);
  return field.kind === "choice" ? { key, property, choices: field.choices } : null;
}

function Field({
  name,
  property,
  value,
  onChange,
}: {
  name: string;
  property: ElicitationProperty;
  value: ElicitationValue | undefined;
  onChange: (v: ElicitationValue | undefined) => void;
}) {
  const field = fieldKind(property);
  const label = property.title ?? name;
  return (
    <label className="block space-y-1">
      <span className="text-foreground text-xs font-medium">{label}</span>
      {property.description && (
        <span className="text-muted-foreground block text-xs">{property.description}</span>
      )}
      {field.kind === "choice" && (
        <select
          className={inputClass}
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value || undefined)}
        >
          <option value="">Choose…</option>
          {field.choices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      )}
      {field.kind === "multi" && (
        <span className="flex flex-wrap gap-3">
          {field.choices.map((c) => {
            const list = Array.isArray(value) ? value : [];
            return (
              <span key={c.value} className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={list.includes(c.value)}
                  onChange={(e) =>
                    onChange(
                      e.target.checked ? [...list, c.value] : list.filter((v) => v !== c.value),
                    )
                  }
                />
                {c.label}
              </span>
            );
          })}
        </span>
      )}
      {field.kind === "boolean" && (
        <input
          type="checkbox"
          checked={value === true}
          onChange={(e) => onChange(e.target.checked)}
        />
      )}
      {field.kind === "number" && (
        <input
          type="number"
          className={inputClass}
          value={typeof value === "number" ? value : ""}
          step={field.integer ? 1 : "any"}
          onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
        />
      )}
      {field.kind === "text" && (
        <input
          type={property.format === "email" ? "email" : "text"}
          className={inputClass}
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </label>
  );
}

type Draft = Record<string, Record<string, ElicitationValue | undefined>>;

export function ElicitationCard({
  elicitation,
  callbacks,
}: {
  elicitation: PendingElicitation;
  callbacks: ElicitationCallbacks;
}) {
  const requests = Object.entries(elicitation.requests);
  const [draft, setDraft] = useState<Draft>(() =>
    Object.fromEntries(
      requests.map(([key, r]) => [
        key,
        isUrlRequest(r)
          ? {}
          : Object.fromEntries(
              Object.entries(r.requestedSchema.properties ?? {}).map(([k, p]) => [
                k,
                initialFieldValue(p, (r.requestedSchema.required ?? []).includes(k)),
              ]),
            ),
      ]),
    ),
  );
  const [problem, setProblem] = useState<string | null>(null);
  const recorded = callbacks.answered[elicitation.interruptId];
  const disabled = !!recorded || callbacks.busy;

  const send = (answers: Record<string, ElicitationAnswer>) => {
    for (const [key, request] of requests) {
      const p = answerProblem(request, answers[key]);
      if (p) return setProblem(p);
    }
    setProblem(null);
    callbacks.onAnswer(elicitation.interruptId, answers);
  };
  const all = (answer: (key: string, r: ElicitationRequest) => ElicitationAnswer) =>
    send(Object.fromEntries(requests.map(([key, r]) => [key, answer(key, r)])));

  const only = requests.length === 1 ? requests[0] : null;
  const quick = only && !isUrlRequest(only[1]) ? singleChoice(only[1]) : null;

  if (recorded) {
    return (
      <DecisionRecord
        ok
        label="Answered"
        detail={
          <>
            {elicitation.server} ·{" "}
            {recorded.sent
              ? "answer sent"
              : callbacks.unanswered === 0
                ? "ready to send"
                : `waiting for ${callbacks.unanswered} more`}
          </>
        }
      />
    );
  }

  return (
    <ApprovalCard
      kind="answer"
      title={`${elicitation.server} asks before it finishes`}
      detail={
        <>
          from the server, not Cameron · your answer goes only to it ·{" "}
          <span className="font-mono">{elicitation.tool}</span>
        </>
      }
    >
      {requests.map(([key, request]) => (
        <div key={key} className={`${decisionField} space-y-3 text-[13px] leading-relaxed`}>
          <BoldOnlyText text={request.message} />
          {isUrlRequest(request) ? (
            <a
              href={request.url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground flex items-center gap-1.5 font-mono text-xs break-all underline underline-offset-2"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {request.url}
            </a>
          ) : (
            !quick &&
            Object.entries(request.requestedSchema.properties ?? {}).map(([name, property]) => (
              <Field
                key={name}
                name={name}
                property={property}
                value={draft[key]?.[name]}
                onChange={(v) => setDraft((d) => ({ ...d, [key]: { ...d[key], [name]: v } }))}
              />
            ))
          )}
        </div>
      ))}

      <div className="flex flex-wrap items-center gap-2">
        {quick ? (
          quick.choices.map((c, i) => (
            <button
              key={c.value}
              type="button"
              disabled={disabled}
              className={i === 0 ? decisionButton : quietDecisionButton}
              onClick={() => all(() => ({ action: "accept", content: { [quick.key]: c.value } }))}
            >
              {c.label}
            </button>
          ))
        ) : (
          <button
            type="button"
            disabled={disabled}
            className={decisionButton}
            onClick={() =>
              all((key, r) =>
                isUrlRequest(r)
                  ? { action: "accept" }
                  : { action: "accept", content: formContent(draft[key]) },
              )
            }
          >
            {requests.some(([, r]) => isUrlRequest(r)) ? "Done" : "Send"}
          </button>
        )}
        <button
          type="button"
          disabled={disabled}
          className={quietDecisionButton}
          onClick={() => all(() => ({ action: "decline" }))}
        >
          Decline
        </button>
        <button
          type="button"
          disabled={disabled}
          className={`${decisionLink} ml-1`}
          onClick={() => all(() => ({ action: "cancel" }))}
        >
          dismiss
        </button>
      </div>
      {problem && <p className="text-destructive m-0 text-xs">{problem}</p>}
      {quick && (
        <p className="text-decision-foreground m-0 text-xs">
          A choice that always allows the tool is kept by {elicitation.server}, not Cameron: it lets
          a scheduled task use it without stopping. Cameron&apos;s own approval still applies to
          every call.
        </p>
      )}
    </ApprovalCard>
  );
}
