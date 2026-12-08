import { Award, CircleCheckBig, Clock, Eye, EyeOff, Medal, PenLine, Trophy } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { standingsData } from "@/server/pages";
import type { AnnotatorRow } from "@/server/stats";
import { Meter } from "../ui/charts";
import { Notice, PageHeader, pct, StatusBadge } from "../ui/components";
import { buttonSecondary, card, icon } from "../ui/styles";
import { standInNames } from "./names";

/** Points, as the page explains them: writing counts most, quality and checking add to it. */
const POINTS = { written: 10, accepted: 5, check: 4 };
const points = (r: AnnotatorRow) => r.written * POINTS.written + r.accepted * POINTS.accepted + r.checks_done * POINTS.check;

const seconds = (s: number | null) => (s === null ? "—" : s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`);

/** Gold, silver and bronze for the podium. */
const PLACES = [
  { Icon: Trophy, color: "text-amber-500", ring: "border-amber-400/60 bg-amber-400/10", label: "1st" },
  { Icon: Medal, color: "text-slate-400", ring: "border-slate-400/60 bg-slate-400/10", label: "2nd" },
  { Icon: Award, color: "text-orange-700 dark:text-orange-400", ring: "border-orange-600/50 bg-orange-600/10", label: "3rd" },
];

export default async function Standings({ searchParams }: PageProps<"/standings">) {
  const [{ me, sprint, sprintRows, allTime, targets }, params] = await Promise.all([standingsData(), searchParams]);
  if (!me) redirect("/login");
  // Real names leave the server only for an admin who asks for them.
  const isAdmin = me.role === "admin";
  const showNames = isAdmin && params.names === "1";

  const total = new Map(allTime.map((r) => [r.id, r]));
  const players = sprintRows
    .filter((r) => r.active && ((targets.get(r.id) ?? 0) > 0 || r.written > 0 || r.checks_total > 0))
    .map((r) => ({ ...r, target: targets.get(r.id) ?? 0, points: points(r), all: total.get(r.id) }));
  const names = standInNames(players.map((p) => p.id), `sprint-${sprint?.id ?? 0}`);
  const ranked = players
    .map((p) => ({ ...p, name: showNames ? p.display_name : names.get(p.id)!, isMe: p.id === me.id }))
    .sort((a, b) => b.points - a.points || b.written + b.checks_done - (a.written + a.checks_done) || a.name.localeCompare(b.name));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Standings"
        sub={
          sprint ? (
            <span className="flex flex-wrap items-center gap-2">
              {sprint.name} <StatusBadge status={sprint.status} />
              <span>· Everyone plays under a random name that changes every sprint.</span>
            </span>
          ) : undefined
        }
        actions={
          isAdmin ? (
            <Link href={showNames ? "/standings" : "/standings?names=1"} className={buttonSecondary}>
              {showNames ? <EyeOff className={icon} aria-hidden="true" /> : <Eye className={icon} aria-hidden="true" />}
              {showNames ? "Hide real names" : "Show real names"}
            </Link>
          ) : undefined
        }
      />

      {ranked.length === 0 ? (
        <Notice>No one is in a sprint yet. The standings fill in once writing starts.</Notice>
      ) : (
        <>
          <p className="text-sm text-muted">
            <b className="text-foreground">Points:</b> {POINTS.written} for each question written, +{POINTS.accepted} when it&apos;s
            accepted, {POINTS.check} for each finished check.
          </p>

          {/* Podium: on wide screens 2nd, 1st, 3rd, with the winner raised in the middle. */}
          <ol className="grid gap-3 sm:grid-cols-3 sm:items-end">
            {ranked.slice(0, 3).map((p, i) => {
              const place = PLACES[i];
              return (
                <li
                  key={p.id}
                  className={`rounded-xl border ${place.ring} space-y-2 p-4 text-center ${i === 0 ? "sm:order-2 sm:pb-8 sm:pt-6" : i === 1 ? "sm:order-1" : "sm:order-3"}`}
                >
                  <place.Icon className={`mx-auto h-8 w-8 ${place.color}`} aria-hidden="true" />
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted">{place.label}</div>
                  <div className="text-lg font-semibold">
                    {p.name}
                    {p.isMe && <YouBadge />}
                  </div>
                  <div className="text-2xl font-bold tabular-nums">{p.points.toLocaleString()} <span className="text-sm font-normal text-muted">pts</span></div>
                  <div className="text-xs text-muted">
                    {p.written} written · {p.accepted} accepted · {p.checks_done} checks
                  </div>
                </li>
              );
            })}
          </ol>

          <ol className={`${card} divide-y divide-line`}>
            {ranked.map((p, i) => (
              <li key={p.id} className={`p-4 ${p.isMe ? "bg-accent/5" : ""}`}>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                  <span className="w-8 shrink-0 text-center text-lg font-bold tabular-nums text-muted">
                    <span className="sr-only">Rank </span>
                    {i + 1}
                  </span>
                  <span className="min-w-[8rem] flex-1 font-medium">
                    {p.name}
                    {p.isMe && <YouBadge />}
                  </span>
                  <span className="order-last w-full sm:order-none sm:w-auto">
                    <Progress label="Written" Icon={PenLine} value={p.written} max={p.target} />
                  </span>
                  <span className="w-full sm:w-auto">
                    <Progress label="Checks" Icon={CircleCheckBig} value={p.checks_done} max={p.checks_total} />
                  </span>
                  <span className="ml-auto text-right text-lg font-bold tabular-nums">
                    {p.points.toLocaleString()} <span className="text-xs font-normal text-muted">pts</span>
                  </span>
                </div>

                <details className="mt-2 pl-12">
                  <summary className="cursor-pointer text-xs text-accent">Details</summary>
                  <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                    <div>
                      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">This sprint</h3>
                      <dl className="space-y-1">
                      <Line label="Questions written" value={p.target ? `${p.written} of ${p.target}` : p.written} />
                      <Line label="Accepted" value={p.accepted} />
                      <Line label="Flagged" value={p.flagged} />
                      <Line label="Acceptance rate" value={pct(p.accepted, p.accepted + p.flagged)} hint="of the decided ones" />
                      <Line label="Checks finished" value={p.checks_total ? `${p.checks_done} of ${p.checks_total}` : 0} />
                      <Line label="Agreed with the setter" value={pct(p.blind_matches, p.blind_answers)} hint="blind answers" />
                      <Line label="Time per check" value={<><Clock className="mr-1 inline h-3 w-3" aria-hidden="true" />{seconds(p.avg_seconds)}</>} />
                      </dl>
                    </div>
                    <div>
                      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">All time</h3>
                      <dl className="space-y-1">
                      <Line label="Questions written" value={p.all?.written ?? 0} />
                      <Line label="Accepted" value={p.all?.accepted ?? 0} />
                      <Line label="Acceptance rate" value={pct(p.all?.accepted ?? 0, (p.all?.accepted ?? 0) + (p.all?.flagged ?? 0))} />
                      <Line label="Checks finished" value={p.all?.checks_done ?? 0} />
                      <Line label="Agreed with the setter" value={pct(p.all?.blind_matches ?? 0, p.all?.blind_answers ?? 0)} />
                      </dl>
                    </div>
                  </div>
                </details>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

function YouBadge() {
  return <span className="ml-2 rounded-full bg-accent px-2 py-0.5 align-middle text-xs font-semibold text-white">You</span>;
}

/** "Written 12 / 20" with a bar; without a target, just the count. */
function Progress({ label, Icon, value, max }: { label: string; Icon: typeof PenLine; value: number; max: number }) {
  return (
    <span className="flex items-center gap-2 text-xs text-muted sm:w-56">
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="shrink-0 whitespace-nowrap tabular-nums">
        {label} <b className="text-foreground">{value}</b>
        {max > 0 && ` / ${max}`}
      </span>
      {max > 0 && <Meter value={value} max={max} color={value >= max ? "bg-emerald-500" : "bg-accent"} className="h-2 flex-1" />}
    </span>
  );
}

function Line({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">
        {label}
        {hint && <span className="text-xs"> ({hint})</span>}
      </dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}
