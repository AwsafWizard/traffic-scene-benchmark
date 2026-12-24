"use client";

import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { secondsText, type BreakdownRow, type BreakdownType, type Tally } from "@/server/humanAnalysis";
import { buttonSecondary, card, td, th } from "../../ui/styles";

export interface BreakdownColumn {
  label: string;
  /** Which column of the breakdown's people it shows. */
  of: number;
  /** Their score, or their median time. */
  show?: "score" | "time";
  /** A total, set in bold. */
  total?: boolean;
}

export interface ColumnGroup {
  label: string;
  columns: BreakdownColumn[];
}

const pct = ({ right, n }: Tally) => (n === 0 ? "—" : `${Math.round((right / n) * 100)}%`);

/** Scores per question type; each type opens to show its subtypes. */
export default function Breakdown({ types, groups, all }: { types: BreakdownType[]; groups: ColumnGroup[]; all: BreakdownRow }) {
  const [open, setOpen] = useState<number[]>([]);
  const everyOpen = types.length > 0 && open.length === types.length;
  const columns = groups.flatMap((g) => g.columns.map((c, i) => ({ ...c, first: i === 0 && groups.length > 1 })));

  const cells = (row: BreakdownRow, muted = false) =>
    columns.map((c) => (
      <td
        key={`${c.label}-${c.of}-${c.show}`}
        className={`${td} whitespace-nowrap text-right tabular-nums ${c.first ? "border-l" : ""} ${c.total ? "font-medium" : ""} ${muted ? "bg-background/60" : ""}`}
      >
        {c.show === "time" ? (
          row.medians[c.of] === null ? "—" : secondsText(row.medians[c.of]!)
        ) : (
          <>
            {pct(row.scores[c.of])}
            {row.scores[c.of].n > 0 && (
              <span className="block text-xs font-normal text-muted">{row.scores[c.of].right}/{row.scores[c.of].n}</span>
            )}
          </>
        )}
      </td>
    ));

  if (types.length === 0) return <p className={`${card} p-4 text-sm text-muted`}>No answers yet.</p>;
  return (
    <div className="space-y-2">
      <button type="button" className={buttonSecondary} onClick={() => setOpen(everyOpen ? [] : types.map((t) => t.id))}>
        {everyOpen ? "Close all" : "Open all subtypes"}
      </button>
      <div className={`${card} overflow-x-auto`}>
        <table className="w-full text-sm">
          <thead>
            {groups.length > 1 && (
              <tr>
                <td />
                {groups.map((g) => (
                  <th key={g.label} scope="colgroup" colSpan={g.columns.length} className="border-l border-line px-3 pt-3 text-left text-xs font-semibold">
                    {g.label}
                  </th>
                ))}
              </tr>
            )}
            <tr>
              <th scope="col" className={th}>Type</th>
              {columns.map((c) => (
                <th key={`${c.label}-${c.of}-${c.show}`} scope="col" className={`${th} text-right align-bottom ${c.first ? "border-l border-line" : ""}`}>{c.label}</th>
              ))}
            </tr>
          </thead>
          {types.map((t) => {
            const isOpen = open.includes(t.id);
            return (
              <tbody key={t.id}>
                <tr>
                  <th scope="row" className={`${td} min-w-56 text-left font-normal`}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpen(isOpen ? open.filter((id) => id !== t.id) : [...open, t.id])}
                      className="flex w-full items-start gap-1.5 text-left hover:text-accent"
                    >
                      <ChevronRight className={`mt-0.5 h-4 w-4 shrink-0 text-muted transition-transform ${isOpen ? "rotate-90" : ""}`} aria-hidden="true" />
                      <span className="font-mono text-xs leading-5 text-muted">{t.code}</span>
                      <span className="font-medium">{t.name}</span>
                    </button>
                  </th>
                  {cells(t)}
                </tr>
                {isOpen &&
                  t.subtypes.map((s) => (
                    <tr key={s.id}>
                      <th scope="row" className={`${td} bg-background/60 pl-9 text-left font-normal`}>
                        <span className="mr-1.5 font-mono text-xs text-muted">{s.code}</span>{s.name}
                      </th>
                      {cells(s, true)}
                    </tr>
                  ))}
              </tbody>
            );
          })}
          <tbody>
            <tr>
              <th scope="row" className={`${td} text-left font-medium`}>All types</th>
              {cells(all)}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
