"use client";

import {
  ChartColumnIncreasing,
  Trophy, CircleCheckBig, UsersRound, MousePointerClick, Download, FileQuestion, FlaskConical, Flag, House, LayoutDashboard, ListChecks, LogOut, Menu, PenLine, Settings, X,
  type LucideIcon,
} from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { logoutAction } from "../actions/auth";
import { Logo } from "./Logo";
import SubmitButton from "./SubmitButton";

type NavItem = { href: string; label: string };

/** Each tab's icon, by its link. The layout (a server component) can't pass components, so they're looked up here. */
const ICONS: Record<string, LucideIcon> = {
  "/": House,
  "/write": PenLine,
  "/questions": ListChecks,
  "/check": CircleCheckBig,
  "/progress": ChartColumnIncreasing,
  "/standings": Trophy,
  "/admin": LayoutDashboard,
  "/admin/sprints": Flag,
  "/admin/questions": FileQuestion,
  "/admin/benchmark": FlaskConical,
  "/admin/baseline": UsersRound,
  "/baseline": MousePointerClick,
  "/admin/export": Download,
  "/admin/settings": Settings,
};

function TabIcon({ href }: { href: string }) {
  const Icon = ICONS[href];
  return Icon ? <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /> : null;
}

/** "/" and "/admin" match only themselves; other tabs also own their sub-pages. */
function isActive(pathname: string, href: string): boolean {
  if (href === "/" || href === "/admin") return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** A thin bar under the clicked tab while its page is on the way. Always rendered, so nothing shifts. */
function PendingBar() {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden="true"
      className={`absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-accent transition-opacity duration-150 ${
        pending ? "animate-pulse opacity-100" : "opacity-0"
      }`}
    />
  );
}

/**
 * The top bar. On wide screens the links sit in a row; on phones they fold
 * into a menu behind a hamburger button.
 */
export default function NavBar({
  nav,
  homeHref,
  displayName,
  accountHref,
}: {
  nav: NavItem[];
  homeHref: string;
  displayName: string;
  accountHref?: string;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const pathname = usePathname();

  const name = accountHref ? (
    <Link href={accountHref} onClick={close} className="text-muted hover:text-foreground">
      {displayName}
    </Link>
  ) : (
    <span className="text-muted">{displayName}</span>
  );
  const signOut = (
    <form action={logoutAction}>
      <SubmitButton
        pending="Signing out…"
        className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1 text-xs hover:bg-background disabled:opacity-50"
      >
        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
        Sign out
      </SubmitButton>
    </form>
  );

  return (
    <header className="border-b border-line bg-surface">
      <nav className="mx-auto flex max-w-6xl items-center gap-1 px-6 py-3">
        <Link href={homeHref} onClick={close} className="mr-4">
          <Logo />
        </Link>
        <div className="hidden flex-wrap items-center gap-1 md:flex">
          {nav.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`relative inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition hover:bg-background hover:text-foreground ${
                  active ? "bg-background font-medium text-foreground" : "text-muted"
                }`}
              >
                <TabIcon href={item.href} />
                {item.label}
                <PendingBar />
              </Link>
            );
          })}
        </div>
        <span className="ml-auto hidden items-center gap-3 text-sm md:flex">
          {name}
          {signOut}
        </span>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls="mobile-nav"
          aria-label={open ? "Close menu" : "Open menu"}
          className="ml-auto rounded-md p-2 text-muted hover:bg-background hover:text-foreground md:hidden"
        >
          {open ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
        </button>
      </nav>
      {open && (
        <div id="mobile-nav" className="border-t border-line px-6 py-3 md:hidden">
          <div className="flex flex-col gap-1">
            {nav.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={close}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-2 rounded-md px-3 py-2 text-sm transition hover:bg-background hover:text-foreground ${
                    active ? "bg-background font-medium text-foreground" : "text-muted"
                  }`}
                >
                  <TabIcon href={item.href} />
                  {item.label}
                </Link>
              );
            })}
          </div>
          <div className="mt-3 flex items-center justify-between gap-3 border-t border-line px-3 pt-3 text-sm">
            {name}
            {signOut}
          </div>
        </div>
      )}
    </header>
  );
}
