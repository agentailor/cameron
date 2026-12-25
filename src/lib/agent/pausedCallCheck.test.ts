import { describe, expect, it } from "vitest";
import { z } from "zod";
import { misfitOf, misfitsAcross } from "./pausedCallCheck";
import { categoryTools } from "./tools/categories";
import { financeTools } from "./tools/finance";
import { transactionEditTools } from "./tools/transactionEdits";

const logExpense = {
  name: "log_expense",
  schema: z.object({
    amount: z.number(),
    note: z.string(),
    account: z.enum(["CHECKING", "CASH"]).default("CHECKING"),
    split: z.array(z.object({ who: z.string() })).optional(),
  }),
};
const args = { amount: 5, note: "Lunch" };

describe("misfitOf", () => {
  it("accepts arguments the tool still takes, with a default filled in", () => {
    expect(misfitOf(args, logExpense)).toBeNull();
  });

  it("names a value that is no longer valid, and one that is now missing", () => {
    expect(misfitOf({ ...args, account: "CREDIT" }, logExpense)).toMatch(/^account: /);
    expect(misfitOf({ note: "Lunch" }, logExpense)).toMatch(/^amount: /);
  });

  it("names arguments parsing would drop without a word, nested ones too", () => {
    const old = { ...args, tip: 1, split: [{ who: "Sam", share: 2 }] };
    expect(misfitOf(old, logExpense)).toBe("no longer used: tip, split.0.share");
  });

  it("can't tell for a tool it doesn't have or a schema it can't parse with", () => {
    expect(misfitOf(args, undefined)).toBeNull();
    expect(misfitOf(args, { name: "x", schema: { type: "object" } })).toBeNull();
  });
});

describe("misfitsAcross", () => {
  const calls = [{ id: "c1", name: "log_expense", args: { ...args, tip: 1 } }];

  it("checks nothing when the release hasn't changed", () => {
    expect(misfitsAcross(null, calls, [logExpense]).size).toBe(0);
  });

  it("says which release asked, which one runs now, and what changed", () => {
    const why = misfitsAcross({ askedOn: "11.2.0", current: "11.3.0" }, calls, [logExpense]);
    expect(why.get("c1")).toContain("v11.2.0 to v11.3.0");
    expect(why.get("c1")).toContain("no longer used: tip");
  });
});

describe("the gated built-in tools", () => {
  it("can all be checked: each has a schema that parses", () => {
    for (const tool of [...financeTools, ...categoryTools, ...transactionEditTools]) {
      expect(typeof (tool.schema as { safeParse?: unknown }).safeParse, tool.name).toBe("function");
    }
  });
});
