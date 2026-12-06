"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Settings } from "lucide-react";
import { isSettingsPath } from "@/lib/settings/sections";

/** The header's way into Settings. Sign-out lives in Settings, under Security. */
export const SettingsLink = () => {
  const active = isSettingsPath(usePathname() ?? "/");
  return (
    <Link
      href="/settings"
      aria-label="Settings"
      aria-current={active ? "page" : undefined}
      title="Settings"
      className={`inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md transition-colors ${
        active
          ? "bg-accent text-foreground"
          : "text-muted-foreground hover:bg-accent hover:text-foreground"
      }`}
    >
      <Settings className="h-[17px] w-[17px]" aria-hidden />
    </Link>
  );
};
