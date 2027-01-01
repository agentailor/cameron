/** Labelled figures, one per line. */
export const UsageRows = ({ rows }: { rows: [string, string][] }) => (
  <dl className="m-0 space-y-1 text-xs">
    {rows.map(([label, value]) => (
      <div key={label} className="flex justify-between gap-4">
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="text-foreground m-0 font-mono">{value}</dd>
      </div>
    ))}
  </dl>
);
