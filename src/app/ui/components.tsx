import { CircleCheck, CircleCheckBig, CircleX, Info, PenLine, Plus, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { buttonSecondary, icon } from "./styles";

const V_STYLE: Record<string, string> = {
  V: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  C: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  I: "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400",
};
const V_NAME: Record<string, string> = { V: "Verifiable", C: "Consensus", I: "Inferential" };

export function VBadge({ v, long = false }: { v: string; long?: boolean }) {
  return (
    <span
      title={V_NAME[v]}
      className={`inline-block shrink-0 whitespace-nowrap rounded border px-1.5 py-0.5 text-xs font-semibold ${V_STYLE[v] ?? ""}`}
    >
      {long ? `${v} · ${V_NAME[v]}` : v}
    </span>
  );
}

const TYPE_SHORT: Record<string, string> = { mcq: "MCQ", true_false: "T/F", description: "Desc" };
const TYPE_NAME: Record<string, string> = { mcq: "Multiple choice", true_false: "True / false", description: "Description" };

/** A question type: multiple choice, true/false or description. */
export function TypeBadge({ type, long = false }: { type: string; long?: boolean }) {
  return (
    <span title={TYPE_NAME[type]} className="inline-block rounded border border-line px-1.5 py-0.5 text-xs text-muted">
      {long ? TYPE_NAME[type] ?? type : TYPE_SHORT[type] ?? type}
    </span>
  );
}

const STATUS_STYLE: Record<string, string> = {
  written: "border-line text-muted",
  checking: "border-accent/30 bg-accent/10 text-accent",
  accepted: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  flagged: "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400",
  returned: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  dropped: "border-line text-muted line-through",
  setup: "border-line text-muted",
  writing: "border-accent/30 bg-accent/10 text-accent",
  verifying: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  paused: "border-line border-dashed text-muted",
  closed: "border-line text-muted",
};
const STATUS_LABEL: Record<string, string> = {
  written: "Written",
  checking: "Being checked",
  accepted: "Accepted",
  flagged: "Flagged",
  returned: "Sent back",
  dropped: "Dropped",
  setup: "Setting up",
  writing: "Writing",
  verifying: "Verifying",
  paused: "Paused",
  closed: "Closed",
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-block rounded border px-1.5 py-0.5 text-xs font-medium ${STATUS_STYLE[status] ?? ""}`}>
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        {sub && <p className="mt-1 text-sm text-muted">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "good" | "warn" | "bad"; children: ReactNode }) {
  const style = {
    info: "border-accent/30 bg-accent/10 text-accent",
    good: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
    warn: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
    bad: "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400",
  }[tone];
  const Icon = { info: Info, good: CircleCheck, warn: TriangleAlert, bad: CircleX }[tone];
  return (
    <div className={`flex gap-2.5 rounded-lg border px-4 py-3 text-sm ${style}`}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** A headline number. `icon` and `tone` (its chip's tint and colour classes) add a small coloured icon beside the label. */
export function Stat({ label, value, sub, icon, tone = "bg-accent/10 text-accent" }: { label: string; value: ReactNode; sub?: ReactNode; icon?: ReactNode; tone?: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-muted">
        {icon && <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${tone}`}>{icon}</span>}
        {label}
      </div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

/**
 * One person's work in four tiles: written, accepted, checks, and one more the page
 * picks (a day streak for the person, blind-match rate for the admin). The same
 * numbers read the same way wherever a person's stats are shown.
 */
export function PersonStats({
  written,
  accepted,
  flagged,
  checks,
  writtenSub,
  checksSub,
  last,
}: {
  written: number;
  accepted: number;
  flagged: number;
  checks: ReactNode;
  writtenSub?: ReactNode;
  checksSub?: ReactNode;
  last: ReactNode;
}) {
  const decided = accepted + flagged;
  return (
    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Written" icon={<PenLine className={icon} aria-hidden="true" />} value={written} sub={writtenSub ?? (written > 0 ? undefined : "None yet")} />
      <Stat
        label="Accepted"
        icon={<CircleCheck className={icon} aria-hidden="true" />}
        tone="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
        value={accepted}
        sub={decided > 0 ? `${pct(accepted, decided)} of decided · ${flagged} flagged` : "None decided yet"}
      />
      <Stat
        label="Checks done"
        icon={<CircleCheckBig className={icon} aria-hidden="true" />}
        tone="bg-violet-500/10 text-violet-700 dark:text-violet-400"
        value={checks}
        sub={checksSub}
      />
      {last}
    </section>
  );
}

export function Progress({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-background" aria-label={`${value} of ${max}`}>
      <div className={`h-full ${pct >= 100 ? "bg-emerald-500" : "bg-accent"}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function pct(n: number, d: number): string {
  return d === 0 ? "—" : `${Math.round((n / d) * 100)}%`;
}

/** A grey placeholder block for loading states. Size it with className. */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-md bg-line/70 ${className}`} />;
}

/** Wraps a loading state so screen readers announce it once. */
export function Loading({ label = "Loading", children }: { label?: string; children: ReactNode }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{label}…</span>
      {children}
    </div>
  );
}

/** A spinner sized to sit inside a button or next to text. */
export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`animate-spin ${className}`} fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/**
 * A rarely used form behind a button: closed, it takes one line; open, the
 * form shows below it. A plain <details>, so it stays open after the form is
 * sent and its result (a new password, say) stays in view.
 */
export function Reveal({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className={`${buttonSecondary} w-fit cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden`}>
        <Plus className="h-4 w-4 transition-transform group-open:rotate-45" aria-hidden="true" />
        {label}
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

/** One short line of help, with the full explanation folded behind "How this works" (or another label). */
export function Help({ lead, label = "How this works", children }: { lead?: ReactNode; label?: string; children: ReactNode }) {
  return (
    <div className="text-sm text-muted">
      {lead && <p>{lead}</p>}
      <details className="mt-0.5">
        <summary className="w-fit cursor-pointer select-none text-xs text-accent hover:underline">{label}</summary>
        <div className="mt-1.5 space-y-2">{children}</div>
      </details>
    </div>
  );
}
