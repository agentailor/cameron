"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { PanelLeft, PanelLeftOpen } from "lucide-react";
import { HOME_QUERY_KEY, fetchHome } from "@/lib/tasks/client";
import { StatusDot } from "@/components/ui/panel";
import { sectionOfPath } from "@/lib/settings/sections";
import { SettingsLink } from "./SettingsLink";

export const isHomePath = (pathname: string) => pathname === "/" || pathname.startsWith("/thread/");
export const isTasksPath = (pathname: string) =>
  pathname === "/tasks" || pathname.startsWith("/tasks/");

/** Every paused task run, from the same query as Home's Needs you; links there. */
const NeedsYou = () => {
  const { data } = useQuery({
    queryKey: HOME_QUERY_KEY,
    queryFn: fetchHome,
    refetchInterval: 30_000,
  });
  if (!data) return null;
  const count = data.needsYou.length;
  if (count === 0) {
    return (
      <span className="text-muted-foreground hidden px-2 text-[13px] sm:inline">
        Nothing waiting
      </span>
    );
  }
  return (
    <Link
      href="/"
      aria-label={`${count} ${count === 1 ? "run needs" : "runs need"} you`}
      className="border-border bg-card hover:bg-accent text-foreground inline-flex h-[34px] items-center gap-2 rounded-full border pr-3 pl-1.5 text-[13px] font-medium transition-colors"
    >
      <span className="bg-foreground text-background inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-semibold">
        {count}
      </span>
      <span className="hidden sm:inline">need{count === 1 ? "s" : ""} you</span>
    </Link>
  );
};

const Tab = ({ href, active, children }: { href: string; active: boolean; children: string }) => (
  <Link
    href={href}
    aria-current={active ? "page" : undefined}
    className={`inline-flex h-[34px] items-center rounded-md px-3 text-sm transition-colors ${
      active
        ? "bg-accent text-foreground font-medium"
        : "text-muted-foreground hover:text-foreground"
    }`}
  >
    {children}
  </Link>
);

/** The app header: mark, Home and Tasks, then what needs you, Settings and status. */
export const AppHeader = ({
  toggleSidebar,
  isSidebarOpen,
  canSignOut,
}: {
  toggleSidebar: () => void;
  isSidebarOpen: boolean;
  canSignOut: boolean;
}) => {
  const pathname = usePathname() ?? "/";
  const settingsSection = sectionOfPath(pathname);

  return (
    <header className="border-border/70 bg-card/60 flex h-16 shrink-0 items-center gap-2 border-b px-3 sm:gap-2.5 md:px-5">
      <button
        type="button"
        onClick={toggleSidebar}
        className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors"
        aria-label={isSidebarOpen ? "Hide sidebar" : "Show sidebar"}
        aria-expanded={isSidebarOpen}
      >
        {isSidebarOpen ? <PanelLeft size={18} /> : <PanelLeftOpen size={18} />}
      </button>
      <Link
        href="/"
        aria-label="Cameron home"
        className="bg-foreground mr-1 inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg"
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="var(--brand)"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M12 3v18M5 8l7-5 7 5" />
        </svg>
      </Link>
      <nav aria-label="Main" className="flex gap-0.5">
        <Tab href="/" active={isHomePath(pathname)}>
          Home
        </Tab>
        <Tab href="/tasks" active={isTasksPath(pathname)}>
          Tasks
        </Tab>
      </nav>
      {settingsSection && (
        <span className="text-muted-foreground hidden min-w-0 truncate font-mono text-xs sm:inline">
          / settings / {settingsSection.id}
        </span>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        <NeedsYou />
        <SettingsLink canSignOut={canSignOut} />
        <span className="text-muted-foreground inline-flex items-center gap-1.5 pl-1 font-mono text-[11px]">
          <StatusDot tone="ok" />
          <span className="hidden sm:inline">local</span>
        </span>
      </div>
    </header>
  );
};
