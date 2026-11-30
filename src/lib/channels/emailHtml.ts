import { Marked, type Tokens } from "marked";

/**
 * A reply's HTML part, rendered from its text: the agent answers in markdown, which reads as raw
 * `##` and `**` in a plain-text email. The text stays the plain part.
 *
 * The answer can quote an email it was sent (a forwarded receipt can carry anything), so the HTML
 * shows only what the text says: raw HTML is escaped, a link always shows where it goes, and an
 * image is its alt text (nothing loads from elsewhere when the email is opened).
 */

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

const SAFE_LINK = /^(https?:|mailto:)/i;

const marked = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html({ text }: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(text);
    },
    link({ href, tokens }: Tokens.Link) {
      const text = this.parser.parseInline(tokens);
      if (!SAFE_LINK.test(href)) return `${text} (${escapeHtml(href)})`;
      const anchor = `<a href="${escapeHtml(href)}">${escapeHtml(href)}</a>`;
      // A bare URL renders as itself; anything else shows its target beside it.
      const plainText = text.replace(/<[^>]+>/g, "");
      return plainText === href || plainText === href.replace(/^mailto:/i, "")
        ? anchor
        : `${text} (${anchor})`;
    },
    image({ text }: Tokens.Image) {
      return text ? `[${escapeHtml(text)}]` : "";
    },
  },
});

const STYLE =
  "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;" +
  "font-size:14px;line-height:1.5;color:#1f1d1a;";

/** Tables get borders inline: most mail clients drop `<style>`. */
function inlineTableStyles(html: string): string {
  return html
    .replace(/<table>/g, '<table style="border-collapse:collapse;margin:8px 0;">')
    .replace(/<th>/g, '<th style="border:1px solid #d6d1c7;padding:4px 8px;text-align:left;">')
    .replace(/<td>/g, '<td style="border:1px solid #d6d1c7;padding:4px 8px;">')
    .replace(
      /<th align="(\w+)">/g,
      '<th style="border:1px solid #d6d1c7;padding:4px 8px;text-align:$1;">',
    )
    .replace(
      /<td align="(\w+)">/g,
      '<td style="border:1px solid #d6d1c7;padding:4px 8px;text-align:$1;">',
    );
}

export function markdownToEmailHtml(text: string): string {
  const body = marked.parse(text, { async: false }) as string;
  return `<div style="${STYLE}">${inlineTableStyles(body)}</div>`;
}
