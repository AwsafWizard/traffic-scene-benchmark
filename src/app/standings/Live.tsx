"use client";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useTransition, type ReactNode } from "react";

/** How often the standings re-fetch while someone is looking at them. */
const EVERY_MS = 20_000;

/**
 * Keeps the standings live, like a contest ranklist: re-fetches them every 20 s
 * while the tab is visible, and at once when the viewer comes back to it.
 * router.refresh() re-renders on the server and swaps the new data in without a
 * reload, so open details and the scroll position stay put.
 */
export function LiveRefresh() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") startTransition(() => router.refresh());
    };
    const timer = setInterval(refresh, EVERY_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400"
      title="The standings update by themselves every 20 seconds"
    >
      <span className={`h-2 w-2 rounded-full bg-emerald-500 ${pending ? "animate-ping" : "animate-pulse"}`} aria-hidden="true" />
      Live
    </span>
  );
}

/**
 * The ranking as an ordered list whose rows slide to their new place when the
 * ranks change, flashing green for a move up and red for a move down. Each row
 * needs a data-rank-key. Rows that keep their rank don't move, so opening someone's
 * details (which shifts the rows below) isn't mistaken for a change.
 */
export function RankList({ className, children }: { className?: string; children: ReactNode }) {
  const list = useRef<HTMLOListElement>(null);
  const before = useRef(new Map<string, { top: number; index: number }>());
  useLayoutEffect(() => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const now = new Map<string, { top: number; index: number }>();
    [...(list.current?.children ?? [])].forEach((child, index) => {
      const el = child as HTMLElement;
      const key = el.dataset.rankKey;
      if (!key) return;
      now.set(key, { top: el.offsetTop, index });
      const old = before.current.get(key);
      if (!old || old.index === index || reduceMotion) return;
      el.animate([{ transform: `translateY(${old.top - el.offsetTop}px)` }, { transform: "none" }], {
        duration: 700,
        easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
      });
      el.animate(
        [{ backgroundColor: index < old.index ? "rgb(16 185 129 / 0.25)" : "rgb(239 68 68 / 0.2)" }, { backgroundColor: "transparent" }],
        { duration: 2500, easing: "ease-out" },
      );
    });
    before.current = now;
  });
  return (
    <ol ref={list} className={className}>
      {children}
    </ol>
  );
}
