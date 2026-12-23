import "katex/dist/katex.min.css";
import type { ComponentProps } from "react";
import rehypeKatex from "rehype-katex";
import remarkMath from "remark-math";
import MDEditor from "@uiw/react-md-editor";
import { cn } from "@/lib/utils";

type MarkdownProps = ComponentProps<typeof MDEditor.Markdown>;

/** Only `$$…$$` is math: with single dollars on, "$12 and $15" would become a formula. */
const MATH_REMARK_PLUGINS: MarkdownProps["remarkPlugins"] = [
  [remarkMath, { singleDollarTextMath: false }],
];
const MATH_REHYPE_PLUGINS: MarkdownProps["rehypePlugins"] = [rehypeKatex];

/** A table ignores `overflow`, so a wrapper scrolls one wider than the message. */
const COMPONENTS: MarkdownProps["components"] = {
  table: ({ node: _node, ...props }) => (
    <div className="cameron-table-scroll">
      <table {...props} />
    </div>
  ),
};

const PREVIEW_STYLE = {
  backgroundColor: "transparent",
  color: "inherit",
  padding: 0,
  fontSize: "1rem",
};

/**
 * A message body rendered as markdown, under the `.cameron-md` overrides in globals.css. `math`
 * renders `$$…$$` as a formula, for the agent's replies only: an owner's text stays as typed.
 */
export function MessageMarkdown({
  source,
  math = false,
  className,
}: {
  source: string;
  math?: boolean;
  className?: string;
}) {
  return (
    <div
      data-color-mode="light"
      className={cn(
        "cameron-md [&_li]:my-1 [&_ol]:ml-6 [&_ol]:list-decimal [&_ul]:ml-6 [&_ul]:list-disc",
        className,
      )}
    >
      <MDEditor.Markdown
        source={source}
        style={PREVIEW_STYLE}
        components={COMPONENTS}
        remarkPlugins={math ? MATH_REMARK_PLUGINS : []}
        rehypePlugins={math ? MATH_REHYPE_PLUGINS : []}
      />
    </div>
  );
}
