import type { UsageTotals } from "@/types/usage";

const scaled = (n: number, unit: string) => `${n >= 100 ? Math.round(n) : +n.toFixed(1)}${unit}`;

/** 940, 38.2k, 512k, 1.2M. */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  // 999.5k and up would round to "1000k".
  return n < 999_500 ? scaled(n / 1000, "k") : scaled(n / 1_000_000, "M");
}

/** Dollars, with a third decimal for the small amounts one message costs. */
export function formatCost(cost: number): string {
  if (cost === 0) return "$0";
  if (cost < 0.001) return "under $0.001";
  return `$${cost.toFixed(cost < 0.1 ? 3 : 2)}`;
}

/** The cost as shown, or null when no provider reported one. */
export function costLabel({ cost, costPartial }: UsageTotals): string | null {
  if (cost === null) return null;
  return costPartial ? `at least ${formatCost(cost)}` : formatCost(cost);
}

/** A token figure, which is a minimum when some calls reported none. */
const tokenFigure = (u: UsageTotals, n: number) =>
  u.unreported > 0 ? `at least ${formatTokens(n)}` : formatTokens(n);

/** "88.2k sent, 1.9k received", or null when nothing was reported. */
export function tokensLabel(u: UsageTotals): string | null {
  if (allUnreported(u)) return null;
  const figures = `${formatTokens(u.input)} sent, ${formatTokens(u.output)} received`;
  return u.unreported > 0 ? `at least ${figures}` : figures;
}

const allUnreported = (u: UsageTotals) => u.unreported === u.calls;

/** One reply in one line: "76.4k tokens · $0.017". Null when the provider reported nothing. */
export function usageLine(u: UsageTotals): string | null {
  const parts = [
    allUnreported(u) ? null : `${tokenFigure(u, u.input + u.output)} tokens`,
    costLabel(u),
  ].filter((p) => p !== null);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** The figures behind the line, in the order every card shows them. */
export function usageRows(u: UsageTotals): [string, string][] {
  const cost = costLabel(u);
  return [
    ...(allUnreported(u)
      ? ([["Tokens", "not reported"]] as [string, string][])
      : ([
          ["Sent", tokenFigure(u, u.input)],
          ["of which cached", tokenFigure(u, u.cached)],
          ["Received", tokenFigure(u, u.output)],
        ] as [string, string][])),
    ["Model calls", String(u.calls)],
    ["Cost", cost ?? "not reported"],
  ];
}
