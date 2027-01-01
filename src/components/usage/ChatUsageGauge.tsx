import { useEffect, useRef, useState } from "react";
import { Gauge } from "lucide-react";
import type { ThreadUsage } from "@/types/usage";
import { CHAT_MESSAGE_LIMIT, gaugeLevel, type GaugeLevel } from "@/lib/chat/limits";
import { formatTokens, usageRows } from "@/lib/format/usage";
import { UsageRows } from "./UsageRows";

/** Light to dark as the chat fills up. The count beside it says the same in numbers. */
const LEVEL_COLOR: Record<GaugeLevel, string> = {
  low: "text-faint",
  medium: "text-muted-foreground",
  high: "text-brand-dim",
};

/** On the message box: how long this chat is, and what it has used so far on a click. */
export const ChatUsageGauge = ({
  usage,
  messages,
}: {
  usage: ThreadUsage | undefined;
  /** Every message in this chat (`countMessages`). */
  messages: number;
}) => {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const count = `${messages}/${CHAT_MESSAGE_LIMIT}`;
  const context = usage?.context != null ? formatTokens(usage.context) : null;

  return (
    <div
      ref={root}
      className="relative"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.stopPropagation();
        setOpen(false);
        chip.current?.focus();
      }}
    >
      <button
        ref={chip}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`This chat's usage: ${messages} of ${CHAT_MESSAGE_LIMIT} messages${context ? `, ${context} tokens` : ""}`}
        className="text-muted-foreground hover:bg-accent hover:text-foreground flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[11px] whitespace-nowrap transition-colors"
      >
        <Gauge
          aria-hidden
          data-level={gaugeLevel(messages)}
          className={`h-3.5 w-3.5 ${LEVEL_COLOR[gaugeLevel(messages)]}`}
        />
        <span className="hidden sm:inline">
          {context && `${context} tokens · `}
          {count}
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="This chat's usage"
          className="border-border bg-card absolute right-0 bottom-full z-20 mb-2 flex w-72 max-w-[calc(100vw-3rem)] flex-col gap-3 rounded-lg border p-3.5 shadow-lg"
        >
          <UsageRows
            rows={[
              ["Messages, with tool results", `${messages} of ${CHAT_MESSAGE_LIMIT}`],
              ["Length now", context ? `${context} tokens` : "not reported"],
            ]}
          />
          {usage && usage.total.calls > 0 && (
            <div className="border-border space-y-1.5 border-t pt-3">
              <p className="text-foreground m-0 text-xs font-medium">Used so far</p>
              <UsageRows rows={usageRows(usage.total)} />
            </div>
          )}
          <p className="text-muted-foreground m-0 text-xs leading-relaxed">
            Every reply sends the whole chat again, so a long chat costs more per message. A new
            chat still has your data and memories.
          </p>
        </div>
      )}
    </div>
  );
};
