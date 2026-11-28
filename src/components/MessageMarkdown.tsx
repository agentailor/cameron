import rehypeKatex from "rehype-katex";
import MDEditor from "@uiw/react-md-editor";
import { cn } from "@/lib/utils";

const PREVIEW_STYLE = {
  backgroundColor: "transparent",
  color: "inherit",
  padding: 0,
  fontSize: "1rem",
};

/**
 * A message body rendered as markdown, under the `.cameron-md` overrides in globals.css. `math`
 * is for the agent's replies only: an owner's "$12 and $15" must not become a formula.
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
        rehypePlugins={math ? [rehypeKatex] : []}
      />
    </div>
  );
}
