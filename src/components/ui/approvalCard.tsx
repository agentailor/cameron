import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/**
 * The card for anything that stops on the owner: an approval, a server's question, a run
 * waiting for them. Amber border plus a 4px brand-soft ring; kinds differ by icon and label.
 */
export const ApprovalCard = ({
  icon: Icon,
  label,
  tag,
  labelId,
  children,
}: {
  icon: LucideIcon;
  /** Mono uppercase, e.g. APPROVAL REQUIRED. */
  label: string;
  /** Right of the label: the tool, the server, a count. */
  tag?: ReactNode;
  /** Set to label a surrounding region by this card's label. */
  labelId?: string;
  children: ReactNode;
}) => (
  <div className="border-brand bg-card overflow-hidden rounded-lg border shadow-[0_0_0_4px_var(--brand-soft)]">
    <div className="border-brand/30 bg-brand/[0.07] flex items-center gap-2 border-b px-3.5 py-2.5">
      <Icon className="text-brand-dim h-4 w-4 shrink-0" aria-hidden />
      <span
        id={labelId}
        className="text-brand-dim font-mono text-[11px] font-semibold tracking-[0.14em]"
      >
        {label}
      </span>
      {tag !== undefined && (
        <span className="text-brand-dim bg-brand/15 ml-auto truncate rounded px-2 py-0.5 font-mono text-[11px]">
          {tag}
        </span>
      )}
    </div>
    {children}
  </div>
);
