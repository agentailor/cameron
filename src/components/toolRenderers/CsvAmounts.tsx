"use client";

/**
 * How a CSV import read the file's amounts: money in and out, and the largest rows as the file
 * writes them beside the value to store. On the approval card it is the only place a misread
 * amount shows before it's written; the import's own arguments are only column names.
 */

interface Side {
  rows: number;
  total: number;
}

interface Amounts {
  decimalSeparator: "." | "," | null;
  decidedBy: "file" | "owner" | null;
  /** Absent on a validation saved before Cameron reported it. */
  directionFrom?: "type_column" | "amount_sign" | "default" | null;
  moneyOut: Side;
  moneyIn: Side;
  largest: { row: number; inFile: string; amount: number; type: string }[];
}

type Payload = Record<string, unknown>;

export function hasCsvAmounts(p: Payload): p is Payload & { amounts: Amounts } {
  const a = p.amounts as Partial<Amounts> | null | undefined;
  return !!a && typeof a === "object" && !!a.moneyOut && !!a.moneyIn && Array.isArray(a.largest);
}

const money = (value: number, currency: unknown) => {
  const code = typeof currency === "string" ? currency : "USD";
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: code }).format(value);
  } catch {
    return `${value.toFixed(2)} ${code}`;
  }
};

const MARK = { ".": "a dot", ",": "a comma" } as const;

export const CsvAmounts = ({ payload }: { payload: Payload & { amounts: Amounts } }) => {
  const { amounts, currency } = payload;
  const refused = Number(payload.skippedUnparsable ?? 0) + Number(payload.skippedBadDate ?? 0);
  const caption = "text-muted-foreground font-mono text-[10px] tracking-[0.12em]";
  const sides = [
    { name: "MONEY OUT", ...amounts.moneyOut },
    { name: "MONEY IN", ...amounts.moneyIn },
  ];

  return (
    <div className="border-border bg-background in-[.decision]:bg-decision-surface space-y-3.5 rounded-md border px-4 py-3.5 in-[.decision]:rounded-xl in-[.decision]:border-transparent">
      <div className="grid grid-cols-2 gap-x-6">
        {sides.map((side) => (
          <div key={side.name} className="flex flex-col gap-1">
            <span className={caption}>{side.name}</span>
            <span className="text-foreground font-mono text-lg font-semibold">
              {money(side.total, currency)}
            </span>
            <span className="text-muted-foreground text-xs">
              {side.rows} {side.rows === 1 ? "row" : "rows"}
            </span>
          </div>
        ))}
      </div>

      {amounts.largest.length > 0 && (
        <table className="w-full border-collapse text-sm">
          <caption className={`${caption} pb-1 text-left`}>LARGEST ROWS</caption>
          <thead>
            <tr className="text-muted-foreground text-xs">
              <th className="py-1 pr-3 text-left font-normal">Row</th>
              <th className="py-1 pr-3 text-left font-normal">In the file</th>
              <th className="py-1 pr-3 text-right font-normal">Amount</th>
              <th className="py-1 text-left font-normal">Direction</th>
            </tr>
          </thead>
          <tbody>
            {amounts.largest.map((r) => (
              <tr key={r.row}>
                <td className="text-muted-foreground py-1 pr-3">{r.row}</td>
                <td className="py-1 pr-3 font-mono wrap-break-word">{r.inFile}</td>
                <td className="py-1 pr-3 text-right font-mono">{money(r.amount, currency)}</td>
                <td className="text-muted-foreground py-1">{r.type === "income" ? "in" : "out"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {amounts.directionFrom === "default" && (
        <p className="text-muted-foreground m-0 text-xs">
          The file doesn&apos;t say which rows are money in or out, so they are all counted as money{" "}
          {amounts.moneyIn.rows > 0 ? "in" : "out"}.
        </p>
      )}

      {(amounts.decimalSeparator || refused > 0) && (
        <p className="text-muted-foreground m-0 text-xs">
          {amounts.decimalSeparator &&
            `Read with ${MARK[amounts.decimalSeparator]} for decimals, ${
              amounts.decidedBy === "owner" ? "as you said" : "from the file"
            }. `}
          {refused > 0 &&
            `${refused} ${refused === 1 ? "row" : "rows"} can't be read and won't be imported.`}
        </p>
      )}
    </div>
  );
};
