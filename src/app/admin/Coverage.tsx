"use client";

import Link from "next/link";
import { useState } from "react";
import type { SubtypeStat } from "@/server/stats";
import { pct, VBadge } from "../ui/components";
import { card, th, td } from "../ui/styles";
import { LIVE_STATUSES, type LiveStatus, Meter, StackedBar, StatusLegend } from "../ui/charts";

interface CategoryGroup {
  code: string;
  name: string;
  subtypes: SubtypeStat[];
  counts: Record<LiveStatus, number>;
  total: number;
}

/** Darker blue for more questions; a dashed outline for none. Light and dark themes each read darker/lighter as "more". */
function heat(n: number): string {
  if (n === 0) return "border border-dashed border-zinc-400 text-muted dark:border-zinc-600";
  if (n <= 3) return "bg-accent/10";
  if (n <= 7) return "bg-accent/25";
  if (n <= 12) return "bg-accent/45";
  if (n <= 19) return "bg-[#3f68d9] text-white dark:bg-[#7ba2ff] dark:text-background";
  return "bg-[#1f45b0] text-white dark:bg-[#b4caff] dark:text-background";
}

/** A subtype's name without its trailing "(…)" gloss, for tight spots. */
const shortName = (name: string) => name.replace(/\s*\([^()]*\)\s*$/, "") || name;

/** How many thin spots to list before folding the rest into a count. */
const THIN_SHOWN = 12;

const HEAT_KEY: [string, string][] = [
  ["0", heat(0)],
  ["1–3", heat(1)],
  ["4–7", heat(4)],
  ["8–12", heat(8)],
  ["13–19", heat(13)],
  ["20+", heat(20)],
];

/** Questions grouped by category and subtype: bars, a coverage heatmap and the table. Picking a category narrows the rest. */
export default function Coverage({ subtypes, sprint }: { subtypes: SubtypeStat[]; sprint: string }) {
  const [picked, setPicked] = useState<string | null>(null);

  // A retired subtype with nothing in it is noise here.
  const shown = subtypes.filter((s) => s.active || s.total > 0 || s.dropped > 0);
  const groups: CategoryGroup[] = [];
  for (const s of shown) {
    let g = groups.find((x) => x.code === s.category_code);
    if (!g) {
      g = { code: s.category_code, name: s.category_name, subtypes: [], counts: { accepted: 0, flagged: 0, returned: 0, checking: 0, written: 0 }, total: 0 };
      groups.push(g);
    }
    g.subtypes.push(s);
    for (const k of LIVE_STATUSES) g.counts[k] += s[k];
    g.total += s.total;
  }

  const all = groups.reduce((n, g) => n + g.total, 0);
  const maxCategory = Math.max(0, ...groups.map((g) => g.total));
  const maxSubtype = Math.max(0, ...shown.map((s) => s.total));
  const writable = shown.filter((s) => s.active && !s.system);
  const top = [...writable].sort((a, b) => b.total - a.total).filter((s) => s.total > 0).slice(0, 6);
  const thin = writable.filter((s) => s.total <= 3).sort((a, b) => a.total - b.total || a.code.localeCompare(b.code, undefined, { numeric: true }));
  const pickedGroup = groups.find((g) => g.code === picked);
  const tableGroups = pickedGroup ? [pickedGroup] : groups;
  const subtypeHref = (s: SubtypeStat) => `/admin/questions?subtype=${s.subtype_id}&sprint=${sprint}`;

  return (
    <>
      <section className={`${card} p-5`}>
        <div className="mb-3.5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-medium">Questions by category</h2>
            <p className="mt-0.5 text-sm text-muted">Pick a category to narrow the subtype coverage and table below.</p>
          </div>
          <StatusLegend keys={LIVE_STATUSES} />
        </div>
        <div className="space-y-0.5">
          {groups.map((g) => {
            const on = picked === g.code;
            return (
              <button
                key={g.code}
                type="button"
                aria-pressed={on}
                onClick={() => setPicked(on ? null : g.code)}
                className={`grid w-full grid-cols-[1.5rem_minmax(0,1fr)_2.5rem_2.5rem] items-center gap-x-3 gap-y-1.5 rounded-lg px-2.5 py-2 text-left transition sm:grid-cols-[1.5rem_minmax(9rem,16rem)_minmax(6rem,1fr)_2.75rem_2.75rem] ${
                  on ? "bg-accent/10" : "hover:bg-background"
                }`}
              >
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-accent/10 text-xs font-semibold text-accent tabular-nums">{g.code}</span>
                <span className={`text-sm leading-snug ${on ? "font-semibold" : ""}`}>{g.name}</span>
                <span className="order-last col-span-4 sm:order-none sm:col-span-1">
                  <StackedBar counts={g.counts} keys={LIVE_STATUSES} max={maxCategory} className="h-3.5" />
                </span>
                <b className="text-right text-sm tabular-nums">{g.total}</b>
                <span className="text-right text-xs text-muted tabular-nums">{pct(g.total, all)}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className={`${card} p-5`}>
        <div className="mb-3.5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-medium">Subtype coverage</h2>
            <p className="mt-0.5 text-sm text-muted">Questions in each subtype, dropped ones aside. Darker means more; dashed means none yet.</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
            {HEAT_KEY.map(([label, cls]) => (
              <span key={label} className="inline-flex items-center gap-1">
                <span aria-hidden="true" className={`h-3 w-5 rounded-[3px] ${cls}`} />
                {label}
              </span>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto">
          <div className="min-w-[44rem] space-y-1.5">
            {groups.map((g) => (
              <div
                key={g.code}
                className={`grid grid-cols-[13rem_1fr] items-center gap-3 transition-opacity ${picked && picked !== g.code ? "opacity-35" : ""}`}
              >
                <span className="text-xs leading-snug text-muted">
                  <b className="text-foreground">{g.code}.</b> {g.name}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {g.subtypes.map((s) => (
                    <Link
                      key={s.subtype_id}
                      href={subtypeHref(s)}
                      title={`${s.code} ${s.name}: ${s.total}`}
                      className={`flex h-[3.125rem] w-[5.75rem] flex-col justify-between rounded-lg px-2 py-1.5 transition hover:ring-2 hover:ring-accent/40 ${heat(s.total)}`}
                    >
                      <span className="text-[11px] opacity-85">{s.code}</span>
                      <b className="text-base leading-none tabular-nums">{s.total}</b>
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className={`${card} p-5`}>
          <h2 className="mb-3 font-medium">Most written subtypes</h2>
          {top.length === 0 ? (
            <p className="text-sm text-muted">No questions yet.</p>
          ) : (
            <ul className="space-y-2.5">
              {top.map((s) => (
                <li key={s.subtype_id} className="grid grid-cols-[2.25rem_minmax(0,1fr)_2.25rem] items-center gap-2.5">
                  <span className="text-xs text-muted tabular-nums">{s.code}</span>
                  <div className="min-w-0">
                    <Link href={subtypeHref(s)} title={s.name} className="block truncate text-sm hover:underline">{shortName(s.name)}</Link>
                    <Meter value={s.total} max={maxSubtype} className="mt-1 h-1.5" />
                  </div>
                  <b className="text-right text-sm tabular-nums">{s.total}</b>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className={`${card} p-5`}>
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <h2 className="font-medium">Thin spots</h2>
            <span className="text-xs text-muted">3 or fewer questions</span>
          </div>
          {thin.length === 0 ? (
            <p className="text-sm text-muted">Every subtype has more than 3 questions.</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {thin.slice(0, THIN_SHOWN).map((s) => (
                  <Link
                    key={s.subtype_id}
                    href={subtypeHref(s)}
                    title={s.name}
                    className={`inline-flex max-w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm hover:underline ${
                      s.total === 0 ? "border-red-500/30 bg-red-500/5" : "border-amber-500/30 bg-amber-500/5"
                    }`}
                  >
                    <span className="text-muted tabular-nums">{s.code}</span>
                    <span className="truncate">{shortName(s.name)}</span>
                    <b className={`tabular-nums ${s.total === 0 ? "text-red-600 dark:text-red-400" : "text-amber-700 dark:text-amber-400"}`}>{s.total}</b>
                  </Link>
                ))}
                {thin.length > THIN_SHOWN && (
                  <span className="inline-flex items-center px-1 text-sm text-muted">and {thin.length - THIN_SHOWN} more</span>
                )}
              </div>
              <p className="mt-3.5 text-xs text-muted">Worth steering setters toward these while writing is open.</p>
            </>
          )}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <h2 className="font-medium">By subtype</h2>
          <div className="flex items-center gap-2 text-sm">
            <span className="rounded-full border border-accent/30 bg-accent/10 px-2.5 py-0.5 text-accent">
              {pickedGroup ? `${pickedGroup.code}. ${pickedGroup.name}` : "All categories"}
            </span>
            {pickedGroup && (
              <button type="button" onClick={() => setPicked(null)} className="rounded-md border border-line bg-surface px-2.5 py-1 text-xs hover:bg-background">
                Show all
              </button>
            )}
          </div>
        </div>
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full min-w-[54rem] text-sm">
            <thead>
              <tr>
                <th className={th}>Subtype</th>
                <th className={th}></th>
                <th className={th}>Status mix</th>
                <th className={`${th} text-right`}>Questions</th>
                <th className={`${th} text-right`}>Accepted</th>
                <th className={`${th} text-right`}>Flagged</th>
                <th className={`${th} text-right`}>Checking</th>
                <th className={th}>Accept rate</th>
              </tr>
            </thead>
            <tbody>
              {tableGroups.map((g) => (
                <SubtypeRows key={g.code} group={g} max={maxSubtype} href={subtypeHref} />
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function SubtypeRows({ group, max, href }: { group: CategoryGroup; max: number; href: (s: SubtypeStat) => string }) {
  return (
    <>
      <tr>
        <td colSpan={8} className="border-t border-line bg-background px-3 py-1.5 text-xs font-semibold text-muted">
          {group.code}. {group.name}
        </td>
      </tr>
      {group.subtypes.map((r) => {
        const decided = r.accepted + r.flagged;
        const rate = decided > 0 ? r.accepted / decided : 0;
        return (
          <tr key={r.subtype_id}>
            <td className={td}>
              <Link href={href(r)} className="hover:underline">
                <span className="text-muted">{r.code}</span> {r.name}
              </Link>
            </td>
            <td className={td}><VBadge v={r.verifiability} /></td>
            <td className={`${td} w-56 align-middle`}>
              <StackedBar counts={r} keys={LIVE_STATUSES} max={max} className="h-2.5" />
            </td>
            <td className={`${td} text-right font-semibold tabular-nums`}>{r.total}</td>
            <td className={`${td} text-right tabular-nums`}>{r.accepted}</td>
            <td className={`${td} text-right tabular-nums ${r.flagged > 0 ? "text-red-600 dark:text-red-400" : ""}`}>{r.flagged}</td>
            <td className={`${td} text-right tabular-nums`}>{r.checking}</td>
            <td className={`${td} w-36`}>
              {decided > 0 ? (
                <div className="flex items-center gap-2">
                  <Meter
                    value={r.accepted}
                    max={decided}
                    color={rate >= 0.75 ? "bg-emerald-600 dark:bg-emerald-500" : rate >= 0.5 ? "bg-accent" : "bg-amber-500"}
                    className="h-1.5"
                  />
                  <span className="w-9 text-right text-xs tabular-nums">{pct(r.accepted, decided)}</span>
                </div>
              ) : (
                <span className="text-xs text-muted">—</span>
              )}
            </td>
          </tr>
        );
      })}
    </>
  );
}
