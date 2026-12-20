/** Small bar charts for the overview and progress pages. Plain markup, so server and client pages can both use them. */

export type StatusKey = "accepted" | "flagged" | "returned" | "checking" | "written" | "dropped";

/** One colour per question status, matching the status badges. */
export const STATUS_COLOR: Record<StatusKey, string> = {
  accepted: "bg-emerald-600 dark:bg-emerald-500",
  flagged: "bg-red-400",
  returned: "bg-amber-500",
  checking: "bg-accent",
  written: "bg-zinc-300 dark:bg-zinc-600",
  dropped: "bg-zinc-500 dark:bg-zinc-400",
};

export const STATUS_NAME: Record<StatusKey, string> = {
  accepted: "Accepted",
  flagged: "Flagged",
  returned: "Sent back",
  checking: "Being checked",
  written: "Not yet sent",
  dropped: "Dropped",
};

/** The statuses a live (not dropped) question can be in, in pipeline order. */
export type LiveStatus = Exclude<StatusKey, "dropped">;
export const LIVE_STATUSES: LiveStatus[] = ["accepted", "flagged", "returned", "checking", "written"];

/**
 * A bar split by status. Each part's width is its share of `max`, so bars on
 * different rows line up against the same scale.
 */
export function StackedBar({
  counts,
  keys,
  max,
  className = "h-3",
}: {
  counts: Partial<Record<StatusKey, number>>;
  keys: StatusKey[];
  max: number;
  className?: string;
}) {
  const parts = keys.filter((k) => (counts[k] ?? 0) > 0);
  const label = parts.map((k) => `${STATUS_NAME[k]} ${counts[k]}`).join(", ") || "None";
  return (
    <div role="img" aria-label={label} className={`flex w-full gap-0.5 ${className}`}>
      {max > 0 &&
        parts.map((k) => (
          <span
            key={k}
            title={`${STATUS_NAME[k]}: ${counts[k]}`}
            className={`h-full rounded-[3px] ${STATUS_COLOR[k]}`}
            style={{ width: `${((counts[k] ?? 0) / max) * 100}%` }}
          />
        ))}
    </div>
  );
}

/** A swatch and a name for each status a chart shows. */
export function StatusLegend({ keys }: { keys: StatusKey[] }) {
  return (
    <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-muted">
      {keys.map((k) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-[3px] ${STATUS_COLOR[k]}`} />
          {STATUS_NAME[k]}
        </span>
      ))}
    </div>
  );
}

/** One bar on a track, `value` out of `max`. */
export function Meter({
  value,
  max,
  color = "bg-accent",
  track = "bg-background",
  className = "h-2",
}: { value: number; max: number; color?: string; track?: string; className?: string }) {
  const width = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className={`w-full overflow-hidden rounded-full ${track} ${className}`} aria-hidden="true">
      <div className={`h-full rounded-full ${color}`} style={{ width: `${width}%` }} />
    </div>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-03" → "3 Dec", without a Date, so no time zone can shift it. */
export const dayLabel = (day: string) => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;

export type ActivityDay = { day: string; written: number; checked: number };

/**
 * One person's last 30 days in a card: a column a day, written at the bottom and
 * checked on top, all against the busiest day. The same chart for the person
 * (My progress) and for the admin (annotator page).
 */
export function ActivityChart({ days, title = "Last 30 days" }: { days: ActivityDay[]; title?: string }) {
  const max = Math.max(1, ...days.map((d) => d.written + d.checked));
  const written = days.reduce((n, d) => n + d.written, 0);
  const checked = days.reduce((n, d) => n + d.checked, 0);
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-medium">{title}</h2>
        <span className="inline-flex gap-3.5 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px] bg-accent" />Written</span>
          <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px] bg-violet-500" />Checked</span>
        </span>
      </div>
      <div role="img" aria-label={`${title}: ${written} written, ${checked} checked`} className="flex h-28 items-end gap-[3px]">
        {days.map((d) => {
          const n = d.written + d.checked;
          return (
            <div key={d.day} title={`${dayLabel(d.day)}: ${d.written} written, ${d.checked} checked`} className="flex h-full min-w-0 flex-1 flex-col-reverse">
              {n === 0 ? (
                <span className="h-0.5 rounded-full bg-line" />
              ) : (
                <>
                  {d.written > 0 && <span className="rounded-[2px] bg-accent" style={{ height: `${(d.written / max) * 100}%` }} />}
                  {d.checked > 0 && <span className="rounded-[2px] bg-violet-500" style={{ height: `${(d.checked / max) * 100}%` }} />}
                </>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex justify-between text-xs text-muted">
        <span>{days.length > 0 ? dayLabel(days[0].day) : ""}</span>
        <span className="tabular-nums">{written} written · {checked} checked</span>
        <span>Today</span>
      </div>
    </section>
  );
}
