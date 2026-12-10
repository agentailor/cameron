"use client";
import { useState } from "react";
import { Info } from "lucide-react";
import { tagClass } from "@/components/ui/panel";

/**
 * One built-in tool: its name and approval badge, with the description behind an (i) button so
 * the page reads as a list of names. Open, the card takes the full row.
 */
export const CapabilityCard = ({
  name,
  badge,
  gated,
  description,
}: {
  name: string;
  badge: string;
  gated: boolean;
  description: string;
}) => {
  const [open, setOpen] = useState(false);
  return (
    <li
      className={`border-border bg-card min-w-0 rounded-lg border px-3 py-2 ${
        open ? "sm:col-span-2" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <code className="text-foreground min-w-0 truncate font-mono text-[13px] font-medium">
          {name}
        </code>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className={tagClass(gated ? "waiting" : "neutral")}>{badge}</span>
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} what ${name} does`}
            className={`hover:bg-accent hover:text-foreground inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md transition-colors ${
              open ? "bg-accent text-foreground" : "text-muted-foreground"
            }`}
          >
            <Info className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      {open && (
        <p className="text-muted-foreground border-border/70 mt-2 border-t border-dashed pt-2 text-[13px] leading-relaxed">
          {description}
        </p>
      )}
    </li>
  );
};
