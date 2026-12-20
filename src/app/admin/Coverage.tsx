"use client";

import { ChevronRight } from "lucide-react";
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

/** The table cell style, centred: names in this table often wrap onto two lines. */
const tdMiddle = td.replace("align-top", "align-middle");

/** A subtype still open for writing with this many questions or fewer is worth steering setters toward. */
const THIN = 3;
const isThin = (s: SubtypeStat) => s.active && !s.system && s.total <= THIN;

/**
 * Questions by type and subtype, in one table: a row per type to start with, each opening to its
 * subtypes. Thin subtypes are marked in place, so the gaps show without a separate list.
 */
export default function Coverage({ subtypes, sprint }: { subtypes: SubtypeStat[]; sprint: string }) {
  // Types open in the table; all closed to start, so it reads as one row per type.
  const [open, setOpen] = useState<Set<string>>(() => new Set());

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

  const maxCategory = Math.max(0, ...groups.map((g) => g.total));
  const thin = shown.filter(isThin).length;
  const allOpen = groups.length > 0 && groups.every((g) => open.has(g.code));
  const toggle = (code: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  const subtypeHref = (s: SubtypeStat) => `/admin/questions?subtype=${s.subtype_id}&sprint=${sprint}`;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2.5">
        <div>
          <h2 className="font-medium">By type and subtype</h2>
          <p className="mt-0.5 text-sm text-muted">
            One row per type; open one to see its subtypes.{" "}
            {thin > 0
              ? `${thin} subtype${thin === 1 ? " has" : "s have"} ${THIN} or fewer questions, marked thin: worth steering setters toward while writing is open.`
              : `Every subtype has more than ${THIN} questions.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <StatusLegend keys={LIVE_STATUSES} />
          <button
            type="button"
            onClick={() => setOpen(allOpen ? new Set() : new Set(groups.map((g) => g.code)))}
            className="rounded-md border border-line bg-surface px-2.5 py-1 text-xs hover:bg-background"
          >
            {allOpen ? "Collapse all" : "Expand all"}
          </button>
        </div>
      </div>
      <div className={`${card} overflow-x-auto`}>
        <table className="w-full min-w-[54rem] text-sm">
          <thead>
            <tr>
              <th className={th}>Type / subtype</th>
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
            {groups.map((g) => (
              <SubtypeRows
                key={g.code}
                group={g}
                open={open.has(g.code)}
                onToggle={() => toggle(g.code)}
                maxGroup={maxCategory}
                href={subtypeHref}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** The numbers both a type's row and a subtype's row show: status mix, counts and accept rate. */
function StatCells({
  counts,
  total,
  max,
  strong,
}: {
  counts: Record<LiveStatus, number>;
  total: number;
  max: number;
  /** A type's totals: a little heavier than its subtypes'. */
  strong?: boolean;
}) {
  const decided = counts.accepted + counts.flagged;
  const rate = decided > 0 ? counts.accepted / decided : 0;
  return (
    <>
      <td className={`${tdMiddle} w-56`}>
        <StackedBar counts={counts} keys={LIVE_STATUSES} max={max} className="h-2.5" />
      </td>
      <td className={`${tdMiddle} text-right font-semibold tabular-nums`}>{total}</td>
      <td className={`${tdMiddle} text-right tabular-nums ${strong ? "font-medium" : ""}`}>{counts.accepted}</td>
      <td className={`${tdMiddle} text-right tabular-nums ${strong ? "font-medium" : ""} ${counts.flagged > 0 ? "text-red-600 dark:text-red-400" : ""}`}>
        {counts.flagged}
      </td>
      <td className={`${tdMiddle} text-right tabular-nums ${strong ? "font-medium" : ""}`}>{counts.checking}</td>
      <td className={`${tdMiddle} w-36`}>
        {decided > 0 ? (
          <div className="flex items-center gap-2">
            <Meter
              value={counts.accepted}
              max={decided}
              color={rate >= 0.75 ? "bg-emerald-600 dark:bg-emerald-500" : rate >= 0.5 ? "bg-accent" : "bg-amber-500"}
              className="h-1.5"
            />
            <span className="w-9 text-right text-xs tabular-nums">{pct(counts.accepted, decided)}</span>
          </div>
        ) : (
          <span className="text-xs text-muted">—</span>
        )}
      </td>
    </>
  );
}

/** A type's totals on one row; opened, its subtypes follow underneath. */
function SubtypeRows({
  group,
  open,
  onToggle,
  maxGroup,
  href,
}: {
  group: CategoryGroup;
  open: boolean;
  onToggle: () => void;
  /** The biggest type's total: type and subtype bars share this scale. */
  maxGroup: number;
  href: (s: SubtypeStat) => string;
}) {
  const thin = group.subtypes.filter(isThin).length;
  return (
    <>
      <tr className="cursor-pointer border-t border-line bg-background/60 hover:bg-background" onClick={onToggle}>
        <td className={`${tdMiddle} min-w-72`} colSpan={2}>
          <button
            type="button"
            aria-expanded={open}
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
            className="flex items-center gap-2 text-left"
          >
            <ChevronRight className={`h-4 w-4 shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`} aria-hidden="true" />
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded bg-accent/10 px-1 text-xs font-semibold text-accent tabular-nums">
              {group.code}
            </span>
            <span>
              <span className="block font-medium leading-snug">{group.name}</span>
              <span className="block text-xs text-muted">
                {group.subtypes.length} subtype{group.subtypes.length === 1 ? "" : "s"}
                {thin > 0 && <span className="text-amber-700 dark:text-amber-400"> · {thin} thin</span>}
              </span>
            </span>
          </button>
        </td>
        <StatCells counts={group.counts} total={group.total} max={maxGroup} strong />
      </tr>
      {open &&
        group.subtypes.map((r) => (
          <tr key={r.subtype_id}>
            <td className={`${tdMiddle} pl-9`}>
              <Link href={href(r)} className="hover:underline">
                <span className="text-muted">{r.code}</span> {r.name}
              </Link>
              {isThin(r) && (
                <span
                  className={`ml-2 rounded border px-1.5 text-xs ${
                    r.total === 0 ? "border-red-500/30 text-red-600 dark:text-red-400" : "border-amber-500/30 text-amber-700 dark:text-amber-400"
                  }`}
                >
                  {r.total === 0 ? "empty" : "thin"}
                </span>
              )}
            </td>
            <td className={tdMiddle}><VBadge v={r.verifiability} /></td>
            <StatCells counts={r} total={r.total} max={maxGroup} />
          </tr>
        ))}
    </>
  );
}
