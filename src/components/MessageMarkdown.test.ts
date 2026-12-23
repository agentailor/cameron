import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MessageMarkdown } from "./MessageMarkdown";

const render = (source: string, math: boolean) =>
  renderToStaticMarkup(createElement(MessageMarkdown, { source, math }));

describe("MessageMarkdown", () => {
  it("renders $$…$$ as a formula in an agent message", () => {
    const html = render("So $$a^2+b^2=c^2$$ holds.", true);
    expect(html).toContain('class="katex"');
    expect(html).not.toContain("$$");
  });

  it("renders a $$ block as a display formula", () => {
    expect(render("$$\na^2+b^2=c^2\n$$", true)).toContain('class="katex-display"');
  });

  it("leaves $$…$$ as typed in an owner message", () => {
    const html = render("$$a^2+b^2=c^2$$", false);
    expect(html).toContain("$$a^2+b^2=c^2$$");
    expect(html).not.toContain("katex");
  });

  it.each([
    ["agent", true],
    ["owner", false],
  ])("keeps dollar amounts as text in an %s message", (_who, math) => {
    const html = render("You spent $12 and $15.", math);
    expect(html).toContain("You spent $12 and $15.");
    expect(html).not.toContain("katex");
  });

  it.each([
    ["agent", true],
    ["owner", false],
  ])("puts a table in its own scroll container in an %s message", (_who, math) => {
    const html = render("| a | b |\n| - | - |\n| 1 | 2 |", math);
    expect(html).toMatch(/<div class="cameron-table-scroll"><table>/);
  });
});
