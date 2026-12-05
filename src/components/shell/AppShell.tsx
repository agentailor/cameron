"use client";
import { ReactNode, useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { ThreadList } from "@/components/ThreadList";
import Sidebar from "@/components/Sidebar";
import { AppHeader } from "./AppHeader";

/** Every app page: the chat list on the left, the header and the page on the right. */
export function AppShell({ children, canSignOut }: { children: ReactNode; canSignOut: boolean }) {
  // Closed on mobile, where the sidebar overlays the page. Resolved after mount for hydration.
  const [isSidebarOpen, setSidebarOpen] = useState(true);

  // The shell persists across pages, so the mobile overlay closes on every navigation too.
  const pathname = usePathname();
  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) setSidebarOpen(false);
  }, [pathname]);
  const toggleSidebar = useCallback(() => setSidebarOpen((v) => !v), []);

  return (
    <div className="bg-background flex h-screen overflow-hidden">
      <Sidebar isOpen={isSidebarOpen} toggle={toggleSidebar}>
        <ThreadList />
      </Sidebar>

      <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader
          toggleSidebar={toggleSidebar}
          isSidebarOpen={isSidebarOpen}
          canSignOut={canSignOut}
        />
        <div className="relative min-h-0 flex-1">{children}</div>
      </div>
    </div>
  );
}
