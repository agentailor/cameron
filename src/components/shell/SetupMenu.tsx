"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bookmark,
  Cpu,
  LayoutGrid,
  LogOut,
  Mail,
  Plug,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";

/** Setup's pages, one link each until they become one page. */
export const SETUP_PAGES: { href: string; label: string; Icon: LucideIcon }[] = [
  { href: "/settings", label: "Model", Icon: Cpu },
  { href: "/connections", label: "Connections", Icon: Plug },
  { href: "/email", label: "Email", Icon: Mail },
  { href: "/memory", label: "Memory", Icon: Bookmark },
  { href: "/capabilities", label: "Capabilities", Icon: LayoutGrid },
];

export const isSetupPath = (pathname: string) =>
  SETUP_PAGES.some((p) => pathname === p.href || pathname.startsWith(`${p.href}/`));

/** `canSignOut`: signed in with a session, not the local owner of a dev server. */
export const SetupMenu = ({ canSignOut }: { canSignOut: boolean }) => {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const active = isSetupPath(pathname);

  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-label="Setup"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md transition-colors ${
          active || open
            ? "bg-accent text-foreground"
            : "text-muted-foreground hover:bg-accent hover:text-foreground"
        }`}
      >
        <SlidersHorizontal className="h-[17px] w-[17px]" aria-hidden />
      </button>
      {open && (
        <nav
          aria-label="Setup"
          className="border-border bg-popover absolute top-full right-0 z-40 mt-1.5 w-52 overflow-hidden rounded-lg border"
        >
          <div className="text-muted-foreground border-border/70 border-b px-3 py-2 font-mono text-[10px] font-semibold tracking-[0.14em]">
            SETUP
          </div>
          <ul className="p-1">
            {SETUP_PAGES.map(({ href, label, Icon }) => (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={pathname === href ? "page" : undefined}
                  className={`flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] transition-colors ${
                    pathname === href
                      ? "bg-accent text-foreground font-medium"
                      : "text-foreground/80 hover:bg-accent hover:text-foreground"
                  }`}
                >
                  <Icon className="text-muted-foreground h-3.5 w-3.5 shrink-0" aria-hidden />
                  {label}
                </Link>
              </li>
            ))}
          </ul>
          {canSignOut && (
            <form
              method="post"
              action="/api/auth/sign-out"
              className="border-border/70 border-t p-1"
            >
              <button
                type="submit"
                className="text-foreground/80 hover:bg-accent hover:text-foreground flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] transition-colors"
              >
                <LogOut className="text-muted-foreground h-3.5 w-3.5 shrink-0" aria-hidden />
                Sign out
              </button>
            </form>
          )}
        </nav>
      )}
    </div>
  );
};
