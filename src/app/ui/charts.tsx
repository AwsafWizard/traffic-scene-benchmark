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
