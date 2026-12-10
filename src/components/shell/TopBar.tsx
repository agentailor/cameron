"use client";
import Link from "next/link";
import { PanelLeftOpen } from "lucide-react";
import { NotificationsBell } from "./NotificationsBell";

/**
 * A slim strip above every page: the bell on the right, always there, and on the left the sidebar
 * toggle and the mark while the sidebar is closed.
 */
export const TopBar = ({
  toggleSidebar,
  isSidebarOpen,
}: {
  toggleSidebar: () => void;
  isSidebarOpen: boolean;
}) => (
  <div className="flex h-12 shrink-0 items-center justify-between px-3 md:px-4">
    <div className={`items-center gap-2 ${isSidebarOpen ? "flex md:hidden" : "flex"}`}>
      <button
        type="button"
        onClick={toggleSidebar}
        className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition-colors"
        aria-label="Show sidebar"
        aria-expanded={isSidebarOpen}
      >
        <PanelLeftOpen className="h-[18px] w-[18px]" />
      </button>
      <Link href="/" aria-label="Cameron home" className="flex items-center gap-2">
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="var(--brand)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M12 3v18M5 8l7-5 7 5" />
        </svg>
        <span className="text-foreground font-mono text-xs font-semibold tracking-[0.12em]">
          CAMERON
        </span>
      </Link>
    </div>
    <div className="ml-auto">
      <NotificationsBell />
    </div>
  </div>
);
