import React, { useEffect } from "react";
import { ChevronLeft } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import Link from "next/link";
import { SidebarNav } from "@/components/shell/SidebarNav";
import { SidebarAccount } from "@/components/shell/SidebarAccount";

interface SidebarProps {
  isOpen: boolean;
  toggle: () => void;
  /** The signed-in owner's email; null when sign-in isn't configured (open to this machine). */
  ownerEmail: string | null;
  children?: React.ReactNode;
}

/** App navigation on top, then the chat list, with the account menu (Settings, Security, Sign out) pinned at the bottom. */
const Sidebar: React.FC<SidebarProps> = ({ isOpen, toggle, ownerEmail, children }) => {
  // Close sidebar on escape key press
  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) toggle();
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [isOpen, toggle]);

  return (
    <>
      {/* On mobile it overlays the page: an opaque background (--sidebar is translucent in the light
          theme), and dvh, since 100vh runs under the browser bar and hides the account row. */}
      <motion.div
        initial={false}
        animate={{
          x: isOpen ? 0 : -256, // 256px = w-64
          width: isOpen ? 256 : 0,
        }}
        transition={{ duration: 0.3, ease: "easeInOut" }}
        className={`border-sidebar-border bg-background md:bg-sidebar fixed top-0 left-0 z-30 h-dvh overflow-hidden border-r md:sticky ${
          isOpen ? "flex" : "hidden md:flex"
        }`}
      >
        <div className="flex h-full w-64 shrink-0 flex-col overflow-hidden px-3 py-4">
          <div className="mb-3 flex items-center justify-between px-1.5">
            <Link href="/" className="flex items-center gap-2">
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
            <button
              onClick={toggle}
              className="text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer rounded-lg p-1.5 transition-colors"
              aria-label="Hide sidebar"
            >
              <ChevronLeft size={18} />
            </button>
          </div>

          <SidebarNav />
          <div className="bg-border/70 mx-2.5 mt-2 h-px" aria-hidden />
          <div className="min-h-0 grow overflow-y-auto">{children}</div>
          <SidebarAccount email={ownerEmail} />
        </div>
      </motion.div>

      {/* Overlay Background - Only show on mobile */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-20 bg-black/60 backdrop-blur-sm md:hidden"
            onClick={toggle}
            aria-hidden="true"
          />
        )}
      </AnimatePresence>
    </>
  );
};

export default Sidebar;
