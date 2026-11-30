import { describe, expect, it } from "vitest";
import { escapeHtml, markdownToEmailHtml } from "./emailHtml";

describe("markdownToEmailHtml", () => {
  it("renders the agent's markdown: headings, bold, tables with inline borders", () => {
    const html = markdownToEmailHtml(
      "## $3.20 on Dining\n\n**Period:** Oct\n\n| A | B |\n|---|--:|\n| x | 1 |",
    );
    expect(html).toContain("<h2>$3.20 on Dining</h2>");
    expect(html).toContain("<strong>Period:</strong>");
    expect(html).toContain('<table style="border-collapse:collapse;');
    expect(html).toContain(
      '<td style="border:1px solid #d6d1c7;padding:4px 8px;text-align:right;">1</td>',
    );
  });

  it("escapes raw HTML, block and inline, so a quoted email can't inject markup", () => {
    const html = markdownToEmailHtml("<script>alert(1)</script>\n\nhi <b onclick=x>there</b>");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b ");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;b onclick=x&gt;");
  });

  it("always shows where a link goes, and drops links that aren't web or mail", () => {
    const html = markdownToEmailHtml(
      "[Your bank](https://evil.example) https://ok.example [x](javascript:alert(1))",
    );
    expect(html).toContain('Your bank (<a href="https://evil.example">https://evil.example</a>)');
    expect(html).toContain('<a href="https://ok.example">https://ok.example</a>');
    expect(html).not.toContain('href="javascript');
    expect(html).toContain("x (javascript:alert(1))");
  });

  it("loads nothing remote: an image is its alt text", () => {
    const html = markdownToEmailHtml("![tracking pixel](https://t.example/p.png)");
    expect(html).not.toContain("<img");
    expect(html).toContain("[tracking pixel]");
  });
});

it("escapeHtml escapes the five characters", () => {
  expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
    "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;",
  );
});
