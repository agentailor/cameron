"use client";
import Link from "next/link";
import { Loader2, Play, Plug } from "lucide-react";
import { ApprovalCard } from "@/components/ui/approvalCard";
import { primaryButton } from "@/components/ui/formStyles";
import { accessFix, describeAccess, type MissingAccess } from "@/lib/tasks/missingAccess";

/**
 * A run paused because a server it needs can't be used: which ones, where to fix them, and
 * Continue. Nothing here signs in; the server re-checks before it continues. See docs/UI.md.
 */
export function MissingAccessCard({
  missing,
  sending,
  refusal,
  onContinue,
}: {
  missing: MissingAccess[] | null;
  sending: boolean;
  refusal: string | null;
  onContinue: () => void;
}) {
  const list = missing ?? [];
  return (
    <ApprovalCard
      icon={Plug}
      label="ACCESS NEEDED"
      tag={
        list.length > 0 ? `${list.length} ${list.length === 1 ? "server" : "servers"}` : undefined
      }
    >
      {list.length > 0 ? (
        <ul className="m-0 list-none p-0">
          {list.map((m) => (
            <li
              key={m.serverId ?? m.server ?? m.tool}
              className="border-brand/20 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 border-t px-3.5 py-2.5 first:border-t-0"
            >
              <span className="text-foreground font-mono text-[13px] font-semibold">
                {m.server ?? m.tool}
              </span>
              <span className="text-muted-foreground text-[13px]">
                {describeAccess(m)} · {accessFix(m)} in Connections
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground m-0 px-3.5 py-2.5 text-[13px]">
          A server this run needs can&apos;t be used.
        </p>
      )}
      <div className="border-brand/20 flex flex-wrap items-center gap-x-3 gap-y-2 border-t px-3.5 py-2.5">
        <span className="text-muted-foreground min-w-0 flex-[1_1_220px] text-xs">
          Fix it, then continue. Cameron checks again first and picks up where the run stopped.
        </span>
        <Link
          href="/connections"
          className="border-border hover:bg-accent text-foreground inline-flex h-8 items-center rounded-md border px-3 text-xs"
        >
          Open Connections
        </Link>
        <button
          type="button"
          disabled={sending}
          onClick={onContinue}
          className={`${primaryButton} inline-flex items-center gap-1.5 text-xs disabled:cursor-default disabled:opacity-50`}
        >
          {sending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Play className="h-3.5 w-3.5" />
          )}
          Continue
        </button>
        {refusal && (
          <p role="alert" className="text-destructive m-0 w-full text-xs">
            {refusal}
          </p>
        )}
      </div>
    </ApprovalCard>
  );
}
