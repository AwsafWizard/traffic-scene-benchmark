import { CircleCheck, Eye, FileText, Flag, ListChecks } from "lucide-react";
import Link from "next/link";
import { adminStatement, scopeRef } from "@/server/adminPages";
import { FLAG_LABEL, type FlagReason } from "@/server/engine";
import { standingsFrom, standingsParts } from "@/server/pages";
import { listSprintsSql, type SprintListRow } from "@/server/sprints";
import { overviewFrom, overviewParts } from "@/server/stats";
import Countdown from "../ui/Countdown";
import { Notice, PageHeader, pct, Stat, VBadge } from "../ui/components";
import { card, icon, link } from "../ui/styles";
import { Meter, STATUS_COLOR, STATUS_NAME, StackedBar, type StatusKey } from "../ui/charts";
import Coverage from "./Coverage";
import DeadlineForm from "./DeadlineForm";
import { ScopePicker } from "./scope";
import { buildBoard } from "../standings/board";
import Leaderboard from "../standings/Leaderboard";
import { showRealNames } from "../standings/realNames";

const fmt = (x: number | null, digits = 2) => (x === null ? "—" : x.toFixed(digits));

/** Every status, dropped included, in the order a question moves through them. */
const PIPELINE: StatusKey[] = ["accepted", "flagged", "returned", "checking", "written", "dropped"];

export default async function AdminOverview({ searchParams }: PageProps<"/admin">) {
  // One statement: the admin check, the sprint scope and every read (see server/adminPages).
  const param = (await searchParams).sprint;
  const { rows, scopeId: sprintId, scopeValue: value } = await adminStatement(
    { sprints: listSprintsSql(), ...overviewParts(scopeRef(param)), ...standingsParts() },
    param,
  );
  const sprints = rows.sprints as SprintListRow[];

  if (sprints.length === 0) {
    return (
      <>
        <PageHeader title="Overview" />
        <Notice>
          No sprints yet. Start by <Link href="/admin/annotators" className="underline">creating annotator accounts</Link>, then{" "}
          <Link href="/admin/sprints" className="underline">set up a sprint</Link>.
        </Notice>
      </>
    );
  }

  const s = overviewFrom(rows);
  // The scope's sprint board, or the overall one for all sprints; none for a sprint still being set up.
  const board = buildBoard(standingsFrom(rows), sprintId ?? "overall");
  const a = s.agreement;
  const decided = s.status.accepted + s.status.flagged;
  const everything = s.status.total + s.status.dropped;
  const maxFlag = Math.max(0, ...s.flagReasons.map((r) => r.n));
  const models = [...s.models].sort((x, y) => y.correct / (y.answered || 1) - x.correct / (x.answered || 1));
  const tagGroups: [string, typeof s.byTag][] = [];
  for (const t of s.byTag) {
    const g = tagGroups.find(([name]) => name === t.group);
    if (g) g[1].push(t);
    else tagGroups.push([t.group, [t]]);
  }
  const sprint = sprints.find((x) => x.id === sprintId);
  const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;

  return (
    <div className="space-y-8">
      <PageHeader title="Overview" actions={<ScopePicker path="/admin" sprints={sprints} value={value} />} />

      {sprint && (
        <section className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Countdown
              label="Writing questions"
              deadline={iso(sprint.writing_deadline)}
              endedAt={iso(sprint.writing_ended_at ?? sprint.verification_started_at)}
              endedLabel="writing ended"
            />
            <Countdown
              label="Grounding (checking)"
              deadline={iso(sprint.checking_deadline)}
              endedAt={iso(sprint.closed_at)}
              endedLabel="sprint closed"
            />
          </div>
          {sprint.status !== "closed" && (
            <details className={card} open={!sprint.writing_deadline && !sprint.checking_deadline}>
              <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Set deadlines</summary>
              <div className="border-t border-line p-4">
                <DeadlineForm sprintId={sprint.id} writing={iso(sprint.writing_deadline)} checking={iso(sprint.checking_deadline)} />
                <p className="mt-2 text-xs text-muted">
                  Times are in your time zone. Leave one empty to clear it. Annotators see the deadline for the stage they&apos;re in on their home page.
                </p>
              </div>
            </details>
          )}
        </section>
      )}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Questions" icon={<FileText className={icon} aria-hidden="true" />} value={s.status.total} sub={`${s.status.dropped} dropped`} />
        <Stat
          label="Accepted"
          icon={<CircleCheck className={icon} aria-hidden="true" />}
          tone="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
          value={s.status.accepted}
          sub={`${pct(s.status.accepted, decided)} of decided`}
        />
        <Stat
          label="Flagged"
          icon={<Flag className={icon} aria-hidden="true" />}
          tone="bg-red-500/10 text-red-600 dark:text-red-400"
          value={<Link href={`/admin/questions?status=flagged&sprint=${value}`} className="hover:underline">{s.status.flagged}</Link>}
          sub={`${s.status.returned} sent back to setters`}
        />
        <Stat
          label="Being checked"
          icon={<Eye className={icon} aria-hidden="true" />}
          tone="bg-amber-500/10 text-amber-700 dark:text-amber-400"
          value={s.status.checking}
          sub={`${s.status.written} not yet sent`}
        />
        <Stat
          label="Checks done"
          icon={<ListChecks className={icon} aria-hidden="true" />}
          tone="bg-violet-500/10 text-violet-700 dark:text-violet-400"
          value={`${s.checks.complete}/${s.checks.total}`}
          sub={pct(s.checks.complete, s.checks.total)}
        />
      </section>

      {board && <Leaderboard board={board} showNames={await showRealNames("admin")} toggle />}

      <section className={`${card} p-5`}>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-medium">Where every question stands</h2>
          <span className="text-sm text-muted tabular-nums">{everything} questions, dropped ones included</span>
        </div>
        <div className="overflow-hidden rounded-full bg-background">
          <StackedBar counts={s.status} keys={PIPELINE} max={everything} className="h-4" />
        </div>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {PIPELINE.map((k) => (
            <span key={k} className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-[3px] ${STATUS_COLOR[k]}`} />
              {STATUS_NAME[k]} <b className="tabular-nums">{s.status[k]}</b>
              <span className="text-muted tabular-nums">{pct(s.status[k], everything)}</span>
            </span>
          ))}
        </div>
      </section>

      <Coverage subtypes={s.bySubtype} sprint={value} />

      <section className="grid gap-4 lg:grid-cols-3">
        <AgreementCard
          v="V"
          color="bg-emerald-500"
          value={a.V.matched}
          of={a.V.checked}
          what="blind answer matched the setter"
          note={`After a mismatch: ${a.V.misread} misread · ${a.V.setterMistake} setter mistakes`}
        />
        <AgreementCard
          v="C"
          color="bg-amber-500"
          value={a.C.allAgree}
          of={a.C.complete}
          what="all three agreed"
          note={`Pairwise agreement ${a.C.pairwise === null ? "—" : `${Math.round(a.C.pairwise * 100)}%`} · Fleiss’ κ ${fmt(a.C.kappa)}`}
        />
        <AgreementCard
          v="I"
          color="bg-red-400"
          value={a.I.accepted}
          of={a.I.complete}
          what="accepted by both checkers"
          note={`Blind pick matched the setter: second ${pct(a.I.blindMatchSecond, a.I.complete)}, third ${pct(a.I.blindMatchThird, a.I.complete)} · judged agreement: second ${pct(a.I.secondAgreed, a.I.complete)}, third ${pct(a.I.thirdAllAgree, a.I.complete)}`}
        />
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className={`${card} p-5`}>
          <div className="mb-3.5 flex items-baseline justify-between gap-2">
            <h2 className="font-medium">Why questions were flagged</h2>
            {s.flagReasons.length > 0 && (
              <Link href={`/admin/questions?status=flagged&sprint=${value}`} className={`${link} text-sm`}>See flagged</Link>
            )}
          </div>
          {s.flagReasons.length === 0 ? (
            <p className="text-sm text-muted">Nothing flagged.</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {s.flagReasons.map((r) => (
                <li key={r.reason}>
                  <div className="mb-1 flex justify-between gap-3">
                    <span>{FLAG_LABEL[r.reason as FlagReason] ?? (r.reason === "resubmitted" ? "Fixed by setter, awaiting review" : r.reason)}</span>
                    <b className="tabular-nums">{r.n}</b>
                  </div>
                  <Meter value={r.n} max={maxFlag} color="bg-red-400" />
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className={`${card} p-5`}>
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-medium">Model check</h2>
            <Link href={`/admin/models/check?sprint=${value}`} className={`${link} text-sm`}>Open the model check</Link>
          </div>
          <p className="mb-3.5 text-sm text-muted">{s.sampleSize} questions in the sample · share answered correctly</p>
          {s.models.length === 0 ? (
            <p className="text-sm text-muted">No model answers yet.</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {models.map((m) => (
                <li key={m.model} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3">
                  <span className="truncate font-mono text-xs" title={m.model}>{m.model}</span>
                  <Meter value={m.correct} max={m.answered} className="h-2.5" />
                  <span className="text-right tabular-nums">
                    <b>{pct(m.correct, m.answered)}</b> <span className="text-xs text-muted">{m.correct}/{m.answered}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {tagGroups.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-medium">By scene tag</h2>
            <span className="inline-flex gap-3.5 text-xs text-muted">
              <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px] bg-accent/60" />Questions</span>
              <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px] bg-red-400" />Flagged share</span>
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(12.5rem,1fr))]">
            {tagGroups.map(([group, tags]) => {
              const max = Math.max(...tags.map((t) => t.total));
              return (
                <div key={group} className={`${card} p-4`}>
                  <h3 className="mb-3 text-xs font-medium uppercase tracking-wide text-muted">{group}</h3>
                  <ul className="space-y-2.5 text-sm">
                    {tags.map((t) => (
                      <li key={t.tag}>
                        <div className="mb-1 flex justify-between gap-2">
                          <span className="truncate">{t.tag}</span>
                          <span className="shrink-0 tabular-nums">
                            <b>{t.total}</b>
                            {t.accepted + t.flagged > 0 && (
                              <span className="ml-1.5 text-xs text-muted" title="Flagged, of accepted and flagged">{pct(t.flagged, t.accepted + t.flagged)} flagged</span>
                            )}
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-background" aria-hidden="true">
                          <div className="flex h-full" style={{ width: `${max > 0 ? (t.total / max) * 100 : 0}%` }}>
                            <span className="flex-1 bg-accent/60" />
                            <span className="bg-red-400" style={{ width: `${t.total > 0 ? (t.flagged / t.total) * 100 : 0}%` }} />
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

/** How often checkers agreed on one verifiability level, with a meter in its badge colour. */
function AgreementCard({ v, color, value, of, what, note }: { v: string; color: string; value: number; of: number; what: string; note: string }) {
  return (
    <div className={`${card} flex flex-col gap-2.5 p-4`}>
      <div className="flex items-center gap-2 font-medium"><VBadge v={v} long /></div>
      <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="text-2xl font-semibold tabular-nums">{pct(value, of)}</span>
        <span className="text-muted">{what} <span className="tabular-nums">({value}/{of})</span></span>
      </p>
      <Meter value={value} max={of} color={color} />
      <p className="text-xs leading-relaxed text-muted">{note}</p>
    </div>
  );
}
