"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { ChevronUp, LogOut, Settings, ShieldCheck } from "lucide-react";
import { isSettingsPath } from "@/lib/settings/sections";
import { CAMERON_RELEASE } from "@/lib/version";
import { clearAllDrafts } from "@/lib/chat/drafts";

const row =
  "flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors cursor-pointer";
const menuItem =
  "flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors cursor-pointer hover:bg-accent";

/**
 * The bottom of the sidebar. Signed in: the owner's address opens a small menu (Settings,
 * Security & sessions, Sign out). Without sign-in (open to this machine) there is no one to sign
 * out, so it is the plain Settings link. The release sits in both.
 */
export const SidebarAccount = ({ email }: { email: string | null }) => {
  const pathname = usePathname() ?? "/";
  const inSettings = isSettingsPath(pathname);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Close on a click elsewhere and on Escape (the links close it themselves).
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const border = "border-border/70 -mx-3 mt-2 border-t px-3 pt-2";

  if (!email) {
    return (
      <div className={`${border} flex items-center gap-1`}>
        <Link
          href="/settings"
          aria-current={inSettings ? "page" : undefined}
          className={`${row} flex-1 ${
            inSettings
              ? "bg-accent text-foreground font-medium"
              : "text-muted-foreground hover:bg-accent hover:text-foreground"
          }`}
        >
          <Settings className="h-[17px] w-[17px] shrink-0" aria-hidden />
          Settings
        </Link>
        <p
          className="text-muted-foreground px-1.5 font-mono text-[11px]"
          title="The release running"
        >
          v{CAMERON_RELEASE}
        </p>
      </div>
    );
  }

  return (
    <div ref={ref} className={`${border} relative`}>
      {open && (
        <div
          role="menu"
          aria-label="Account"
          className="border-border bg-card absolute right-3 bottom-[calc(100%-0.25rem)] left-3 z-40 rounded-xl border p-1.5 shadow-lg"
        >
          <div className="border-border/70 mb-1 border-b px-2.5 pt-1 pb-2">
            <p className="text-muted-foreground m-0 text-xs">Signed in as</p>
            <p className="text-foreground m-0 text-[13px] font-medium break-all">{email}</p>
          </div>
          <Link
            role="menuitem"
            href="/settings"
            onClick={() => setOpen(false)}
            className={menuItem}
          >
            <Settings className="h-[17px] w-[17px] shrink-0" aria-hidden />
            Settings
          </Link>
          <Link
            role="menuitem"
            href="/settings/security"
            onClick={() => setOpen(false)}
            className={menuItem}
          >
            <ShieldCheck className="h-[17px] w-[17px] shrink-0" aria-hidden />
            Security &amp; sessions
          </Link>
          <form method="post" action="/api/auth/sign-out" onSubmit={() => clearAllDrafts()}>
            <button
              type="submit"
              role="menuitem"
              className={`${menuItem} text-destructive hover:bg-destructive/10`}
            >
              <LogOut className="h-[17px] w-[17px] shrink-0" aria-hidden />
              Sign out
            </button>
          </form>
          <p
            className="text-muted-foreground m-0 px-2.5 pt-1.5 font-mono text-[11px]"
            title="The release running"
          >
            v{CAMERON_RELEASE}
          </p>
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`${row} ${
          open || inSettings
            ? "bg-accent text-foreground"
            : "text-muted-foreground hover:bg-accent hover:text-foreground"
        }`}
      >
        <span
          aria-hidden
          className="bg-foreground text-background grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold uppercase"
        >
          {email[0]}
        </span>
        <span className="text-foreground min-w-0 flex-1 truncate text-left">{email}</span>
        <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden />
      </button>
    </div>
  );
};
