import React from "react";

/**
 * Text that may quote untrusted content (an email subject, say): only `**bold**` is rendered,
 * never links, images or HTML.
 */
export function BoldOnlyText({ text, className }: { text: string; className?: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return (
    <p className={className ?? "text-foreground text-sm break-words whitespace-pre-wrap"}>
      {parts.map((part, i) =>
        /^\*\*[^*]+\*\*$/.test(part) ? (
          <strong key={i}>{part.slice(2, -2)}</strong>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        ),
      )}
    </p>
  );
}
