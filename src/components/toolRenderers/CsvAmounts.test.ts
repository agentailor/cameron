import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ToolArgs, ToolResult } from ".";

const ARGS = { fileKey: "f.csv", mapping: { amount: "Montant", note: "Libellé" }, currency: "EUR" };
const VALIDATION = {
  ok: true,
  validated: true,
  currency: "EUR",
  skippedUnparsable: 1,
  skippedBadDate: 0,
  amounts: {
    decimalSeparator: ",",
    decidedBy: "file",
    moneyOut: { rows: 2, total: 1254.5 },
    moneyIn: { rows: 0, total: 0 },
    largest: [{ row: 4, inFile: "1.250,00", amount: 1250, type: "expense" }],
  },
};

const card = (preview: Record<string, unknown> | null) =>
  renderToStaticMarkup(
    createElement(ToolArgs, {
      toolName: "import_transactions_csv",
      args: ARGS,
      gate: true,
      preview,
    }),
  );

describe("the approval card of a CSV import", () => {
  it("shows the totals and the largest rows as the file writes them", () => {
    const html = card(VALIDATION);
    expect(html).toContain("MONEY OUT");
    expect(html).toContain("MONEY IN");
    expect(html).toMatch(/1[.,\s]?254[.,]50/);
    expect(html).toContain("1.250,00");
    expect(html).toContain("a comma for decimals, from the file");
    expect(html).toContain("1 row can&#x27;t be read");
    expect(html).toContain("Montant");
  });

  it("says when the file didn't give a direction", () => {
    expect(card(VALIDATION)).not.toContain("which rows are money in or out");
    const amounts = { ...VALIDATION.amounts, directionFrom: "default" };
    expect(card({ ...VALIDATION, amounts })).toContain("all counted as money out");
  });

  it("says so when nothing validated this plan", () => {
    expect(card(null)).toContain("was not validated");
  });

  // An approval that was waiting before the upgrade.
  it("still shows the plan when its validation has no amounts", () => {
    const html = card({ ok: true, validated: true });
    expect(html).toContain("Montant");
    expect(html).not.toContain("MONEY OUT");
  });
});

it("doesn't head a validation as written", () => {
  const render = (payload: object) =>
    renderToStaticMarkup(
      createElement(ToolResult, {
        toolName: "validate_csv_import",
        content: JSON.stringify(payload),
      }),
    );
  expect(render(VALIDATION)).toContain("CHECKED, NOTHING WRITTEN");
  expect(render(VALIDATION)).toContain("LARGEST ROWS");
});
