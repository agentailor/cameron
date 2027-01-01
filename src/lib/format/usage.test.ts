import { describe, expect, it } from "vitest";
import { formatCost, formatTokens, tokensLabel, usageLine, usageRows } from "./usage";
import { addUp } from "@/lib/usage/usage";

const call = (input: number | null, output: number | null, cost: number | null) => ({
  input,
  cacheRead: null,
  cacheWrite: null,
  output,
  cost,
});

describe("formatTokens", () => {
  it.each([
    [940, "940"],
    [1000, "1k"],
    [38_249, "38.2k"],
    [512_400, "512k"],
    [999_700, "1M"],
    [1_240_000, "1.2M"],
  ])("%i is %s", (n, text) => expect(formatTokens(n)).toBe(text));
});

describe("formatCost", () => {
  it.each([
    [0, "$0"],
    [0.00025911, "under $0.001"],
    [0.0174, "$0.017"],
    [0.4249, "$0.42"],
    [12.5, "$12.50"],
  ])("%d is %s", (n, text) => expect(formatCost(n)).toBe(text));
});

describe("usageLine", () => {
  it("shows tokens and cost", () => {
    expect(usageLine(addUp([call(76_100, 284, 0.0174)]))).toBe("76.4k tokens · $0.017");
  });

  it("leaves out what wasn't reported", () => {
    expect(usageLine(addUp([call(100, 10, null)]))).toBe("110 tokens");
    expect(usageLine(addUp([call(null, null, null)]))).toBeNull();
  });

  it("says when the cost is only part of it", () => {
    const partial = addUp([call(100, 10, 0.05), call(100, 10, null)]);
    expect(usageLine(partial)).toBe("220 tokens · at least $0.050");
  });
});

it("says tokens are a minimum when some calls reported none", () => {
  const partial = addUp([call(1000, 100, null), call(null, null, null)]);
  expect(usageLine(partial)).toBe("at least 1.1k tokens");
  expect(tokensLabel(partial)).toBe("at least 1k sent, 100 received");
  expect(Object.fromEntries(usageRows(partial))).toMatchObject({
    Sent: "at least 1k",
    Received: "at least 100",
  });
  expect(tokensLabel(addUp([call(1000, 100, null)]))).toBe("1k sent, 100 received");
});

it("says not reported in the details, never zero", () => {
  const rows = Object.fromEntries(usageRows(addUp([call(null, null, null)])));
  expect(rows).toEqual({ Tokens: "not reported", "Model calls": "1", Cost: "not reported" });
});
