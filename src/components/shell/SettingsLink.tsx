"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogOut, Settings } from "lucide-react";
import { isSettingsPath } from "@/lib/settings/sections";

/** The header's way into Settings, and sign-out when there is a session to end. */
export const SettingsLink = ({ canSignOut }: { canSignOut: boolean }) => {
  const active = isSettingsPath(usePathname() ?? "/");
  const icon =
    "inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md transition-colors";
  return (
    <>
      <Link
        href="/settings"
        aria-label="Settings"
        aria-current={active ? "page" : undefined}
        title="Settings"
        className={`${icon} ${
          active
            ? "bg-accent text-foreground"
            : "text-muted-foreground hover:bg-accent hover:text-foreground"
        }`}
      >
        <Settings className="h-[17px] w-[17px]" aria-hidden />
      </Link>
      {canSignOut && (
        <form method="post" action="/api/auth/sign-out">
          <button
            type="submit"
            aria-label="Sign out"
            title="Sign out"
            className={`${icon} text-muted-foreground hover:bg-accent hover:text-foreground`}
          >
            <LogOut className="h-[17px] w-[17px]" aria-hidden />
          </button>
        </form>
      )}
    </>
  );
};
