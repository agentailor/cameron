import React from "react";

/**
 * Text that may quote untrusted content (an email subject, say): only `**bold**` is rendered,
 * never links, images or HTML.
 */
export function BoldOnlyText({
  text,
  className,
  as: Tag = "p",
}: {
  text: string;
  className?: string;
  /** `span` inside a heading or a line of text. */
  as?: "p" | "span";
}) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return (
    <Tag className={className ?? "text-foreground text-sm break-words whitespace-pre-wrap"}>
      {parts.map((part, i) =>
        /^\*\*[^*]+\*\*$/.test(part) ? (
          <strong key={i}>{part.slice(2, -2)}</strong>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        ),
      )}
    </Tag>
  );
}
