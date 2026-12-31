import { describe, expect, it } from "vitest";
import { decideDirections, type DirectionOptions } from "./direction";
import type { AmountMark } from "./amount";

type Row = [amount: number, mark: AmountMark | null, typeText?: string];

function decide(rows: Row[], opts: Partial<DirectionOptions> = {}) {
  return decideDirections(
    rows.map(([amount, mark, typeText = ""]) => ({ amount, mark, typeText })),
    { hasTypeColumn: false, ...opts },
  );
}

describe("without a type column", () => {
  it("keeps the default when every amount has the same sign, and says so", () => {
    expect(
      decide([
        [5, null],
        [6, null],
      ]),
    ).toEqual({
      ok: true,
      from: "default",
      rows: ["expense", "expense"],
    });
    expect(
      decide([
        [5, "-"],
        [6, "-"],
      ]),
    ).toMatchObject({ ok: true, rows: ["expense", "expense"] });
    expect(decide([[5, null]], { typeDefault: "income" as never })).toMatchObject({
      rows: ["income"],
    });
  });

  // Every one of these used to import all its rows as expenses.
  it.each<[string, Row[], number[]]>([
    [
      "a minus among plain amounts",
      [
        [5, "-"],
        [6, null],
      ],
      [0, 1],
    ],
    [
      "a minus and a plus",
      [
        [5, "+"],
        [6, "-"],
      ],
      [1, 0],
    ],
    [
      "only pluses: the column is signed",
      [
        [5, "+"],
        [6, "+"],
      ],
      [0],
    ],
    [
      "CR on some rows only",
      [
        [5, null],
        [6, "CR"],
      ],
      [0, 1],
    ],
  ])("asks about %s", (_name, rows, examples) => {
    expect(decide(rows)).toEqual({ ok: false, examples });
  });

  it("doesn't count a zero as a sign", () => {
    expect(
      decide([
        [5, "-"],
        [0, null],
      ]),
    ).toMatchObject({ ok: true, from: "default" });
  });

  it("follows the owner's answer, either way round", () => {
    const rows: Row[] = [
      [5, "-"],
      [6, null],
      [7, "+"],
    ];
    expect(decide(rows, { amountSign: "negative_is_expense" })).toMatchObject({
      from: "amount_sign",
      rows: ["expense", "income", "income"],
    });
    expect(decide(rows, { amountSign: "positive_is_expense" })).toMatchObject({
      rows: ["income", "expense", "expense"],
    });
  });

  it("reads CR as money in and DR as money out, whatever the answer for the rest", () => {
    expect(
      decide([
        [5, "CR"],
        [6, "DR"],
      ]),
    ).toMatchObject({
      from: "amount_sign",
      rows: ["income", "expense"],
    });
    expect(
      decide(
        [
          [5, "CR"],
          [6, null],
        ],
        { amountSign: "positive_is_expense" },
      ),
    ).toMatchObject({ rows: ["income", "expense"] });
  });
});

describe("with a type column", () => {
  const typed = { hasTypeColumn: true };

  it("uses the type, whichever single sign each one is written with", () => {
    expect(
      decide(
        [
          [5, "-", "Debit"],
          [6, null, "credit"],
          [7, "-", "debit "],
        ],
        typed,
      ),
    ).toEqual({
      ok: true,
      from: "type_column",
      rows: ["expense", "income", "expense"],
    });
  });

  it("refuses a value in neither list, an empty one included", () => {
    expect(
      decide(
        [
          [5, null, "CRDT"],
          [6, null, ""],
        ],
        typed,
      ),
    ).toMatchObject({
      rows: ["type_unrecognized", "type_unrecognized"],
    });
    const typeValues = { expense: ["", "DBIT"], income: ["CRDT"] };
    expect(
      decide(
        [
          [5, null, "CRDT"],
          [6, null, ""],
        ],
        { ...typed, typeValues },
      ),
    ).toMatchObject({
      rows: ["income", "expense"],
    });
  });

  it("refuses the rows whose sign goes against the rest of their type", () => {
    const typeValues = { expense: ["Purchase"], income: ["Payment"] };
    const rows: Row[] = [
      [20, null, "Purchase"],
      [30, null, "Purchase"],
      [20, "-", "Purchase"], // a refund
      [50, "-", "Payment"],
    ];
    expect(decide(rows, { ...typed, typeValues })).toMatchObject({
      rows: ["expense", "expense", "sign_contradicts_type", "income"],
    });
  });

  it("refuses both sides when neither sign is the usual one", () => {
    expect(
      decide(
        [
          [5, null, "debit"],
          [6, "-", "debit"],
        ],
        typed,
      ),
    ).toMatchObject({
      rows: ["sign_contradicts_type", "sign_contradicts_type"],
    });
  });

  it("refuses a CR or DR that disagrees with the type", () => {
    expect(
      decide(
        [
          [5, "CR", "debit"],
          [6, "DR", "debit"],
        ],
        typed,
      ),
    ).toMatchObject({
      rows: ["sign_contradicts_type", "expense"],
    });
  });
});
