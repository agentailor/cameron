"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, CalendarClock, House, Mail, MessageSquarePlus, Plug } from "lucide-react";
import type { ComponentType } from "react";
import {
  isActivityPath,
  isConnectionsPath,
  isEmailPath,
  isHomePath,
  isTasksPath,
} from "./navPaths";

const row = "flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors";
const idle = "text-muted-foreground hover:bg-accent hover:text-foreground";
const current = "bg-accent text-foreground font-medium";

const Item = ({
  href,
  label,
  icon: Icon,
  active,
}: {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  active: boolean;
}) => (
  <Link
    href={href}
    aria-current={active ? "page" : undefined}
    className={`${row} ${active ? current : idle}`}
  >
    <Icon className="h-[17px] w-[17px] shrink-0" aria-hidden />
    {label}
  </Link>
);

/** The app's main destinations, top of the sidebar. New chat is a plain row, not a button. */
export const SidebarNav = () => {
  const pathname = usePathname() ?? "/";
  return (
    <nav aria-label="Main" className="flex flex-col gap-0.5">
      <Link href="/" className={`${row} text-foreground hover:bg-accent`}>
        <MessageSquarePlus className="h-[17px] w-[17px] shrink-0" aria-hidden />
        New chat
      </Link>
      <Item href="/" label="Home" icon={House} active={isHomePath(pathname)} />
      <Item href="/activity" label="Activity" icon={Activity} active={isActivityPath(pathname)} />
      <Item
        href="/tasks"
        label="Automated tasks"
        icon={CalendarClock}
        active={isTasksPath(pathname)}
      />
      <Item
        href="/settings/connections"
        label="Connections"
        icon={Plug}
        active={isConnectionsPath(pathname)}
      />
      <Item href="/settings/email" label="Email" icon={Mail} active={isEmailPath(pathname)} />
    </nav>
  );
};
