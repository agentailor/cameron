import { useId, useState } from "react";
import type { TurnUsage } from "@/types/usage";
import { usageLine, usageRows } from "@/lib/format/usage";
import { UsageRows } from "./UsageRows";

/** What answering one message used: a line under the reply, its details on a click. */
export const TurnUsageLine = ({ usage }: { usage: TurnUsage }) => {
  const [open, setOpen] = useState(false);
  const id = useId();
  const line = usageLine(usage);
  if (!line) return null;
  return (
    // Under the reply's text, past its icon.
    <div className="-mt-4 ml-9">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={id}
        className="text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer rounded-md px-2 py-1 font-mono text-[11px] transition-colors"
      >
        {line}
      </button>
      {open && (
        <div id={id} className="bg-surface-warm mt-1 ml-2 max-w-72 rounded-lg px-3 py-2.5">
          <UsageRows rows={usageRows(usage)} />
        </div>
      )}
    </div>
  );
};
