"use client";

import {
  ChartColumnIncreasing,
  Trophy, CircleCheckBig, UsersRound, MousePointerClick, FileQuestion, FlaskConical, Flag, House, Images, ListChecks, LogOut, Menu, PenLine, Settings, X,
  type LucideIcon,
} from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { logoutAction } from "../actions/auth";
import { Logo } from "./Logo";
import { activeNav, type NavItem } from "./nav";
import SubmitButton from "./SubmitButton";

/** Each top tab's icon, by its link. The layout (a server component) can't pass components, so they're looked up here. */
const ICONS: Record<string, LucideIcon> = {
  "/": House,
  "/write": PenLine,
  "/questions": ListChecks,
  "/check": CircleCheckBig,
  "/progress": ChartColumnIncreasing,
  "/standings": Trophy,
  "/baseline": MousePointerClick,
  "/admin": Flag,
  "/admin/questions": FileQuestion,
  "/admin/benchmark": FlaskConical,
  "/admin/images": Images,
  "/admin/annotators": UsersRound,
  "/admin/settings": Settings,
};

function TabIcon({ href }: { href: string }) {
  const Icon = ICONS[href];
  return Icon ? <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /> : null;
}

/** A thin bar under the clicked tab while its page is on the way. Always rendered, so nothing shifts. */
function PendingBar({ inset = "inset-x-3" }: { inset?: string }) {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden="true"
      className={`absolute ${inset} -bottom-px h-0.5 rounded-full bg-accent transition-opacity duration-150 ${
        pending ? "animate-pulse opacity-100" : "opacity-0"
      }`}
    />
  );
}

/**
 * The top bar. On wide screens the tabs sit in a row; below 1024px they fold
 * into a menu behind a hamburger button, since five tabs and a long name don't
 * fit on one line there. The tab whose group holds this page shows
 * that group's pages as a row of sub-tabs underneath, on every screen size.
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
  const active = activeNav(nav, pathname);

  const name = accountHref ? (
    <Link href={accountHref} onClick={close} title={displayName} className="max-w-40 truncate text-muted hover:text-foreground">
      {displayName}
    </Link>
  ) : (
    <span title={displayName} className="max-w-40 truncate text-muted">{displayName}</span>
  );
  const signOut = (
    <form action={logoutAction}>
      <SubmitButton
        pending="Signing out…"
        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-line px-2.5 py-1 text-xs hover:bg-background disabled:opacity-50"
      >
        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
        Sign out
      </SubmitButton>
    </form>
  );

  return (
    <header className="border-b border-line bg-surface">
      <nav className="mx-auto flex max-w-6xl items-center gap-1 px-6 py-3" aria-label="Main">
        <Link href={homeHref} onClick={close} className="mr-4 shrink-0">
          <Logo />
        </Link>
        <div className="hidden items-center gap-1 lg:flex">
          {nav.map((item) => {
            const on = item === active.item;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={on && !item.sub ? "page" : undefined}
                className={`relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm transition hover:bg-background hover:text-foreground ${
                  on ? "bg-background font-medium text-foreground" : "text-muted"
                }`}
              >
                <TabIcon href={item.href} />
                {item.label}
                <PendingBar />
              </Link>
            );
          })}
        </div>
        <span className="ml-auto hidden min-w-0 items-center gap-3 whitespace-nowrap text-sm lg:flex">
          {name}
          {signOut}
        </span>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls="mobile-nav"
          aria-label={open ? "Close menu" : "Open menu"}
          className="ml-auto rounded-md p-2 text-muted hover:bg-background hover:text-foreground lg:hidden"
        >
          {open ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
        </button>
      </nav>
      {open && (
        <div id="mobile-nav" className="border-t border-line px-6 py-3 lg:hidden">
          <div className="flex flex-col gap-1">
            {nav.map((item) => {
              const on = item === active.item;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={close}
                  className={`flex items-center gap-2 rounded-md px-3 py-2 text-sm transition hover:bg-background hover:text-foreground ${
                    on ? "bg-background font-medium text-foreground" : "text-muted"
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
      {active.item?.sub && (
        <nav
          aria-label={active.item.label}
          className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-6"
        >
          {active.item.sub.map((link) => {
            const on = link === active.sub;
            return (
              <Link
                key={link.href}
                href={link.href}
                onClick={close}
                aria-current={on ? "page" : undefined}
                className={`relative whitespace-nowrap border-b-2 px-3 pb-2 pt-1 text-sm transition ${
                  on ? "border-accent font-medium text-foreground" : "border-transparent text-muted hover:text-foreground"
                }`}
              >
                {link.label}
                <PendingBar inset="inset-x-0" />
              </Link>
            );
          })}
        </nav>
      )}
    </header>
  );
}
