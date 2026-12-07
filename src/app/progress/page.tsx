import { CircleCheck, CircleCheckBig, Flame, PenLine, Sparkles } from "lucide-react";
import Link from "next/link";
import { progressData, type ProgressDay } from "@/server/pages";
import { LIVE_STATUSES, Meter, STATUS_COLOR, STATUS_NAME, StackedBar, StatusLegend, type StatusKey } from "../ui/charts";
import { PageHeader, pct, Stat } from "../ui/components";
import { card, icon, link } from "../ui/styles";

/** Round numbers worth reaching; past the last, every next hundred. */
const MILESTONES = [10, 25, 50, 100, 150, 200, 300, 400, 500];
const nextMilestone = (n: number) => MILESTONES.find((m) => m > n) ?? (Math.floor(n / 100) + 1) * 100;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-03" → "3 Dec", without a Date, so no time zone can shift it. */
const dayLabel = (day: string) => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;

/** Days in a row with something written or checked, ending today, or yesterday if today is still empty. */
function streak(days: ProgressDay[]): number {
  const active = days.map((d) => d.written + d.checked > 0);
  let i = active.length - 1;
  if (i >= 0 && !active[i]) i--;
  let n = 0;
  while (i >= 0 && active[i]) {
    n++;
    i--;
  }
  return n;
}

const STATUS_ORDER: StatusKey[] = [...LIVE_STATUSES, "dropped"];

export default async function MyProgress() {
  // The whole page in one database round trip (see server/pages).
  const { status, categories, checks, activity, best } = await progressData();
  const count = (k: StatusKey) => status[k] ?? 0;
  const total = LIVE_STATUSES.reduce((n, k) => n + count(k), 0);
  const everything = total + count("dropped");
  const accepted = count("accepted");
  const decided = accepted + count("flagged");
  const goal = nextMilestone(total);
  const days = streak(activity);
  const subtypes = categories.reduce((n, c) => n + c.subtypes, 0);
  const maxCategory = Math.max(0, ...categories.map((c) => c.total));

  return (
    <div className="space-y-6">
      <PageHeader title="My progress" sub="Everything you've written and checked, across all sprints." />

      <section className="flex flex-wrap items-center gap-4 rounded-xl border border-accent/25 bg-accent/5 p-5">
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent">
          <Sparkles className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-[999_1_18rem] space-y-2">
          <p className="font-medium">
            {accepted > 0
              ? `${accepted} of your questions ${accepted === 1 ? "is" : "are"} in the benchmark.`
              : total > 0
                ? `You've written ${total} question${total === 1 ? "" : "s"} so far.`
                : "Your first question is waiting to be written."}
          </p>
          <Meter value={total} max={goal} track="bg-surface" />
          <p className="text-sm text-muted">
            {goal - total} more to reach <b className="text-foreground">{goal}</b> written.
          </p>
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Written"
          icon={<PenLine className={icon} aria-hidden="true" />}
          value={total}
          sub={total > 0 ? `${subtypes} subtype${subtypes === 1 ? "" : "s"} in ${categories.length} type${categories.length === 1 ? "" : "s"}` : "None yet"}
        />
        <Stat
          label="Accepted"
          icon={<CircleCheck className={icon} aria-hidden="true" />}
          tone="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
          value={accepted}
          sub={decided > 0 ? `${pct(accepted, decided)} of your decided questions` : "None decided yet"}
        />
        <Stat
          label="Checks done"
          icon={<CircleCheckBig className={icon} aria-hidden="true" />}
          tone="bg-violet-500/10 text-violet-700 dark:text-violet-400"
          value={checks}
          sub="Blind answers given"
        />
        <Stat
          label="Day streak"
          icon={<Flame className={icon} aria-hidden="true" />}
          tone="bg-amber-500/10 text-amber-700 dark:text-amber-400"
          value={days >= activity.length ? `${days}+` : days}
          sub={best && best.n > 0 ? `Best day: ${best.n} on ${dayLabel(best.day)}` : "Write or check to start one"}
        />
      </section>

      <section className={`${card} p-5`}>
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-medium">Last 30 days</h2>
          <span className="inline-flex gap-3.5 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px] bg-accent" />Written</span>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px] bg-violet-500" />Checked</span>
          </span>
        </div>
        <Activity days={activity} />
      </section>

      <section className={`${card} p-5`}>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-medium">Where your questions are</h2>
          <Link href="/questions" className={`${link} text-sm`}>My questions</Link>
        </div>
        {everything === 0 ? (
          <p className="text-sm text-muted">Nothing here yet. Your questions show up here once you write them.</p>
        ) : (
          <>
            <div className="overflow-hidden rounded-full bg-background">
              <StackedBar counts={status} keys={STATUS_ORDER} max={everything} className="h-4" />
            </div>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
              {STATUS_ORDER.filter((k) => count(k) > 0).map((k) => (
                <span key={k} className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-[3px] ${STATUS_COLOR[k]}`} />
                  {STATUS_NAME[k]} <b className="tabular-nums">{count(k)}</b>
                </span>
              ))}
            </div>
          </>
        )}
      </section>

      {categories.length > 0 && (
        <section className={`${card} p-5`}>
          <div className="mb-3.5 flex flex-wrap items-start justify-between gap-3">
            <h2 className="font-medium">By category</h2>
            <StatusLegend keys={LIVE_STATUSES} />
          </div>
          <ul className="space-y-3">
            {categories.map((c) => (
              <li
                key={c.code}
                className="grid grid-cols-[1.5rem_minmax(0,1fr)_2.5rem] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[1.5rem_minmax(9rem,16rem)_minmax(6rem,1fr)_2.5rem]"
              >
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-accent/10 text-xs font-semibold text-accent tabular-nums">{c.code}</span>
                <span className="text-sm leading-snug">
                  {c.name}
                  <span className="block text-xs text-muted">{c.subtypes} subtype{c.subtypes === 1 ? "" : "s"}</span>
                </span>
                <span className="order-last col-span-3 sm:order-none sm:col-span-1">
                  <StackedBar counts={c} keys={LIVE_STATUSES} max={maxCategory} className="h-3.5" />
                </span>
                <b className="text-right text-sm tabular-nums">{c.total}</b>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** A column a day: written at the bottom, checked on top, all against the busiest day. */
function Activity({ days }: { days: ProgressDay[] }) {
  const max = Math.max(1, ...days.map((d) => d.written + d.checked));
  const written = days.reduce((n, d) => n + d.written, 0);
  const checked = days.reduce((n, d) => n + d.checked, 0);
  return (
    <div>
      <div role="img" aria-label={`Last 30 days: ${written} written, ${checked} checked`} className="flex h-28 items-end gap-[3px]">
        {days.map((d) => {
          const n = d.written + d.checked;
          return (
            <div
              key={d.day}
              title={`${dayLabel(d.day)}: ${d.written} written, ${d.checked} checked`}
              className="flex h-full min-w-0 flex-1 flex-col-reverse"
            >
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
    </div>
  );
}
