import { CircleHelp } from "lucide-react";
import { BoldOnlyText } from "@/components/ui/boldOnlyText";

/** An answered `ask_owner` call in the transcript: the question and what the owner said. */

interface Payload {
  ok?: boolean;
  question?: string;
  answered?: boolean;
  declined?: boolean;
  choice?: string;
  text?: string;
}

export const isQuestionAnswer = (p: Record<string, unknown>): boolean =>
  p.ok === true && typeof p.question === "string";

export function QuestionAnswer({ payload }: { payload: Record<string, unknown> }) {
  const p = payload as Payload;
  const answer = p.declined
    ? "Declined"
    : typeof p.choice === "string"
      ? p.choice
      : typeof p.text === "string"
        ? `“${p.text}”`
        : "—";
  return (
    <div className="border-border bg-card space-y-1.5 rounded-lg border px-3.5 py-3">
      <span className="text-muted-foreground flex items-center gap-1.5 font-mono text-[10px] tracking-[0.13em]">
        <CircleHelp className="h-3 w-3" aria-hidden /> QUESTION · FROM CAMERON
      </span>
      <BoldOnlyText
        text={p.question ?? ""}
        className="text-foreground m-0 text-sm break-words whitespace-pre-wrap"
      />
      <p className="m-0 text-sm">
        <span className="text-muted-foreground">Your answer: </span>
        <span className={p.declined ? "text-muted-foreground italic" : "text-foreground"}>
          {answer}
        </span>
      </p>
    </div>
  );
}
