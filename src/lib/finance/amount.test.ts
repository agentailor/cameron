import { describe, expect, it } from "vitest";
import { detectAmountFormat, readAmount, type DecimalSeparator } from "./amount";

/** Reads a column the way the import does: the format from all of it, then each value. */
function readColumn(values: string[], declared?: DecimalSeparator) {
  const format = detectAmountFormat(values, declared);
  if (!format.ok) return format.problem;
  return values.map((v) => {
    const read = readAmount(v, format);
    return "refused" in read ? read.refused : read.amount;
  });
}

describe("one value beside plain amounts in the same style", () => {
  // Every row of these read as something else, or not at all, before the column decided.
  it.each([
    // Read right before, and still.
    ["12,50", "0,99", 12.5],
    ["12.50", "0.99", 12.5],
    ["1234,56", "0,99", 1234.56],
    ["1 234,56", "0,99", 1234.56],
    ["1\u00a0234,56", "0,99", 1234.56],
    ["1\u202f234,56", "0,99", 1234.56],
    ["1'234.56", "0.99", 1234.56],
    ["1’234.56", "0.99", 1234.56],
    ["CHF 1'234.50", "0.99", 1234.5],
    ["EUR 12,50", "0,99", 12.5],
    ["$12.50", "0.99", 12.5],
    ["US$ 12.50", "0.99", 12.5],
    ["12,50 zł", "0,99", 12.5],
    [".50", "0.99", 0.5],
    ["$.50", "0.99", 0.5],
    ["1234", "0.99", 1234],
    ["0.00", "0.99", 0],
    // Read about 1,000 times too small before.
    ["1.234,56", "0,99", 1234.56],
    ["1,234.56", "0.99", 1234.56],
    ["€1,234.56", "0.99", 1234.56],
    ["1.234,56 €", "0,99", 1234.56],
    ["1.234.567,89", "0,99", 1234567.89],
    ["1,234,567.89", "0.99", 1234567.89],
    ["1,23,456.78", "0.99", 123456.78],
    ["1,234", "0.99", 1234],
    ["1.234", "0,99", 1234],
    // The dot of an abbreviation was read as the decimal mark.
    ["Fr. 12.50", "0.99", 12.5],
    ["Rs.500", "0.99", 500],
    ["Rs. 1,500.00", "0.99", 1500],
  ])("reads %j (beside %j) as %d", (value, beside, amount) => {
    expect(readColumn([value, beside])).toEqual([amount, Number(beside.replace(",", "."))]);
  });

  it.each([
    ["-12.50", "-"],
    ["\u221212.50", "-"],
    ["12.50-", "-"],
    ["(12.50)", "-"],
    ["-€12.50", "-"],
    ["€ -12.50", "-"],
    ["+12.50", "+"],
    ["12.50", null],
    ["12.50 CR", "CR"],
    ["€12.50 dr", "DR"],
    ["12.50 EUR CR", "CR"],
    ["12.50CR", "CR"],
  ])("reads %j as 12.50 and keeps its mark", (value, mark) => {
    const format = detectAmountFormat([value]);
    expect(format.ok && readAmount(value, format)).toEqual({ amount: 12.5, mark });
  });

  it.each([
    ["", "amount_unparseable"],
    ["-", "amount_unparseable"],
    ["abc", "amount_unparseable"],
    ["--12", "amount_unparseable"],
    ["1.23E+05", "amount_unparseable"],
    ["1.5e3", "amount_unparseable"],
    ["Ref 12345", "amount_unparseable"],
    ["2026-07-05", "amount_unparseable"],
    ["12/05/2026", "amount_unparseable"],
    ["N/A 3", "amount_unparseable"],
    ["5%", "amount_unparseable"],
    ["12.50 (was 20.00)", "amount_unparseable"],
    ["-12.50 CR", "amount_unparseable"],
    ["12.50 CREDIT", "amount_unparseable"],
    ["1.234,567.89", "amount_unparseable"],
    ["12,34", "amount_unparseable"],
    ["12.345", "amount_ambiguous"],
    ["0.00012345", "amount_too_precise"],
    ["1234.567", "amount_too_precise"],
    ["1000000000000.00", "amount_too_large"],
  ])("refuses %j as %s", (value, reason) => {
    // Three plain amounts, so a stray value never looks like a second style.
    const format = detectAmountFormat(["0.99", "12.50", "3.10"]);
    expect(format.ok && readAmount(value, format)).toEqual({ refused: reason });
  });
});

describe("the column decides, or nobody does", () => {
  it.each<[string, string[], ReturnType<typeof readColumn>]>([
    ["European", ["-1.250,00", "3.400,00", "-4,50"], [1250, 3400, 4.5]],
    ["English", ["1,250.00", "4.50"], [1250, 4.5]],
    ["whole numbers", ["1000", "20", "1 234"], [1000, 20, 1234]],
    ["a repeated mark groups", ["1.234.567", "2.500"], [1234567, 2500]],
    // Both could mean something else, and nothing beside them says which.
    ["only values that read two ways", ["1,234", "2,500"], "ambiguous"],
    ["a single such value", ["1.234"], "ambiguous"],
    ["beside whole numbers", ["1,234", "500"], "ambiguous"],
    ["both marks used for decimals", ["12,50", "12.50"], "mixed"],
    // The comma is the decimal mark here, which doesn't prove 1,234 has three decimals.
    ["one value against the column", ["1,234", "12,50"], ["amount_ambiguous", 12.5]],
  ])("%s", (_name, values, expected) => {
    expect(readColumn(values)).toEqual(expected);
  });

  it("shows both readings of what it can't settle", () => {
    expect(detectAmountFormat(["500", " 1,234 "])).toEqual({
      ok: false,
      problem: "ambiguous",
      examples: [{ index: 1, text: "1,234", withDot: 1234, withComma: 1.234 }],
    });
  });
});

describe("the owner's answer", () => {
  it("settles a column that reads two ways", () => {
    expect(readColumn(["1,234", "2,500"], ".")).toEqual([1234, 2500]);
    // As decimals, 2,500 is 2.50 and 1,234 is finer than a cent: refused, never rounded.
    expect(readColumn(["1,234", "2,500"], ",")).toEqual(["amount_too_precise", 2.5]);
  });

  it("refuses the rows that don't fit it in a mixed column, and the ones still unclear", () => {
    expect(readColumn(["12,50", "12.50", "1,234"], ".")).toEqual([
      "amount_unparseable",
      12.5,
      "amount_ambiguous",
    ]);
  });

  it("is turned down when the file says otherwise", () => {
    expect(readColumn(["12,50", "1.234"], ".")).toBe("contradicted");
  });
});
