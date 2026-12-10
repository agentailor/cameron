"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Settings } from "lucide-react";
import { isSettingsPath } from "@/lib/settings/sections";

/** The way into Settings, pinned at the bottom of the sidebar. Sign-out is under Security. */
export const SidebarSettings = () => {
  const active = isSettingsPath(usePathname() ?? "/");
  return (
    <Link
      href="/settings"
      aria-current={active ? "page" : undefined}
      className={`flex h-9 flex-1 items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors ${
        active
          ? "bg-accent text-foreground font-medium"
          : "text-muted-foreground hover:bg-accent hover:text-foreground"
      }`}
    >
      <Settings className="h-[17px] w-[17px] shrink-0" aria-hidden />
      Settings
    </Link>
  );
};
