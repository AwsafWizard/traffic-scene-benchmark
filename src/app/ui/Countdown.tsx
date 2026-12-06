"use client";

import { Clock } from "lucide-react";
import { useSyncExternalStore } from "react";
import { card } from "./styles";

/**
 * A live countdown to a stage deadline, ticking every second. Past the deadline
 * it keeps counting, below zero. Once the stage has ended it stops, showing how
 * far ahead of (or behind) the deadline it finished.
 *
 * Times only render in the browser, so they're in the viewer's own time zone
 * and the server's HTML never disagrees with the first client render.
 */

// One shared one-second clock for every countdown on the page.
let now = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  now = Date.now();
  timer ??= setInterval(() => {
    now = Date.now();
    listeners.forEach((l) => l());
  }, 1000);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** "3d 04:12:09", or "-1d 02:00:00" once it's passed. */
export function formatSpan(ms: number): string {
  const sign = ms < 0 ? "-" : "";
  const total = Math.floor(Math.abs(ms) / 1000);
  const d = Math.floor(total / 86400);
  const pad = (n: number) => String(n).padStart(2, "0");
  const hms = `${pad(Math.floor((total % 86400) / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  return `${sign}${d > 0 ? `${d}d ` : ""}${hms}`;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function Countdown({
  label,
  deadline,
  endedAt,
  endedLabel,
}: {
  label: string;
  /** ISO timestamp, or null when no deadline is set. */
  deadline: string | null;
  /** When the stage ended (ISO), which freezes the count. */
  endedAt?: string | null;
  /** What ending the stage means, e.g. "writing ended". */
  endedLabel?: string;
}) {
  const clock = useSyncExternalStore(subscribe, () => now, () => null);

  let value = "—";
  let tone = "text-muted";
  let sub = "No deadline set";
  if (deadline && clock !== null) {
    const ended = endedAt ? new Date(endedAt).getTime() : null;
    const left = new Date(deadline).getTime() - (ended ?? clock);
    value = formatSpan(left);
    if (ended !== null) {
      tone = left < 0 ? "text-red-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400";
      sub = `Due ${when(deadline)} · ${endedLabel ?? "ended"} ${left < 0 ? "late" : "on time"}`;
    } else {
      tone = left < 0 ? "text-red-600 dark:text-red-400" : "text-foreground";
      sub = `Due ${when(deadline)}${left < 0 ? " · overdue" : ""}`;
    }
  } else if (deadline) {
    sub = "";
  }

  return (
    <div className={`${card} space-y-1 p-4`}>
      <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted">
        <Clock className="h-3.5 w-3.5" aria-hidden="true" /> {label}
      </div>
      <div className={`font-mono text-2xl font-semibold tabular-nums ${tone}`}>{value}</div>
      <div className="min-h-4 text-xs text-muted">{sub}</div>
    </div>
  );
}
