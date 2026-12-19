import { ArrowLeft, CircleCheckBig, PenLine } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { standingsData } from "@/server/pages";
import { Notice, PageHeader, pct } from "../../ui/components";
import { card, link, td, th } from "../../ui/styles";
import { buildBoard, pickBoard, type SprintEntry } from "../board";
import { LiveRefresh } from "../Live";
import { boardQuery, ExpertBar, ExpertRules, fmt, Line, PercentBar, seconds, span, tone, when, WritingTimeline, YouBadge } from "../parts";
import { showRealNames } from "../realNames";
import { EXPERT, RULES } from "../score";

/**
 * One person's standing on one board, in full: how their score was made and what
 * they did. Linked from the board by an id that only means something on that
 * board, so following someone from one board to another takes the admin's view
 * or being them.
 */
export default async function PlayerStanding({ params, searchParams }: PageProps<"/standings/[player]">) {
  const [{ me, facts, version }, { player }, query] = await Promise.all([standingsData(), params, searchParams]);
  if (!me) redirect("/login");
  // Baseliners only answer the baseline questions; the standings are the annotators'.
  if (me.role === "baseliner") redirect("/baseline");
  const isAdmin = me.role === "admin";
  const showNames = await showRealNames(me.role);
  const board = buildBoard(facts, pickBoard(facts, query.board))!;
  const p = board.players.find((x) => x.key === player);
  if (!p) notFound();
  const isMe = p.id === me.id;
  const name = showNames ? p.realName : p.name;
  const back = `/standings${boardQuery(board.id)}`;

  return (
    <div className="space-y-6">
      <Link href={back} className={`${link} inline-flex items-center gap-1 text-sm`}>
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {board.title} standings
      </Link>
      <PageHeader
        title={name}
        sub={
          <span>
            {isMe && <YouBadge />} Rank {p.rank} of {board.players.length} · {board.title}
            {board.id === "overall" && ` · ${p.entries.length} sprint${p.entries.length === 1 ? "" : "s"}`}
            <span className="ml-2">
              <LiveRefresh version={version} />
            </span>
          </span>
        }
        actions={
          <div className={`text-4xl font-bold tabular-nums ${board.sprint?.kind === "expert" ? "" : tone(p.score)}`}>
            {fmt(p.score)}
            {board.sprint?.kind === "expert" && <span className="text-base font-normal text-muted"> pts</span>}
          </div>
        }
      />
      {board.id === "overall" ? (
        <Overall entries={p.entries} score={p.score} openSprints={isAdmin || isMe} />
      ) : p.entries[0].result.expert ? (
        <ExpertDetail e={p.entries[0]} showQuestions={isAdmin || isMe} />
      ) : (
        <SprintDetail e={p.entries[0]} showNote={isAdmin || isMe} />
      )}
    </div>
  );
}

/** An expert sprint: the models each accepted question fooled, and what each was worth. */
function ExpertDetail({ e, showQuestions }: { e: SprintEntry; showQuestions: boolean }) {
  const x = e.result.expert!;
  const q = e.quality;
  return (
    <>
      <ExpertRules />
      <section className={`${card} space-y-3 p-4`}>
        <ExpertBar e={x} />
        <dl className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
          <Line label="Questions written" value={e.writtenAt.length} />
          <Line label="Accepted by the checkers" value={q.accepted} />
          <Line label="Flagged by the checkers" value={q.flagged} />
          <Line label="Accepted questions the models answered" value={x.questions} />
          <Line label="Model answers fooled" value={`${x.fooled} of ${x.answers}`} />
          <Line label="Points" value={<b>{fmt(x.points)}</b>} />
        </dl>
      </section>
      {showQuestions && x.byQuestion.length > 0 && (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Question</th>
                <th className={th}>Type</th>
                <th className={th}>Models fooled (points each, up to {EXPERT.pointsPerModel})</th>
                <th className={`${th} text-right`}>Points</th>
              </tr>
            </thead>
            <tbody>
              {x.byQuestion.map((row) => (
                <tr key={row.id}>
                  <td className={`${td} whitespace-nowrap tabular-nums`}>{row.code}</td>
                  <td className={`${td} whitespace-nowrap`}>{row.category}</td>
                  <td className={td}>
                    <span className="text-muted">{row.fooled.length} of {row.answered}</span>
                    {row.fooled.length > 0 && ": "}
                    {row.fooled.map((f) => `${f.model} ${fmt(f.points)}`).join(", ")}
                  </td>
                  <td className={`${td} text-right font-medium tabular-nums`}>{fmt(row.points)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function SprintDetail({ e, showNote }: { e: SprintEntry; showNote: boolean }) {
  const { writing: w, checking: c } = e.result;
  const q = e.quality;
  const s = e.sprint;
  return (
    <>
      {w && c && (
        <p className="text-sm text-muted">
          Writing <b className="text-foreground">{fmt(w.score)}</b> × {RULES.writingWeight * 100}% + checking <b className="text-foreground">{fmt(c.score)}</b> ×{" "}
          {RULES.checkingWeight * 100}% = <b className="text-foreground">{fmt(e.result.score)}</b>
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <section className={`${card} space-y-3 p-4`}>
          <h2 className="flex items-center gap-2 font-semibold">
            <PenLine className="h-4 w-4" aria-hidden="true" /> Writing
          </h2>
          {w ? (
            <>
              <PercentBar label="Done in time" Icon={PenLine} percent={w.percent} value={w.onTime} max={w.target} />
              {Object.values(w.corrected).some(Boolean) && (
                <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  The numbers marked “set by admin” were entered by hand because the app’s record doesn’t show what happened.
                  {showNote && w.note && <span className="mt-1 block">Admin’s note: {w.note}</span>}
                </p>
              )}
              <dl className="space-y-1 text-sm">
                <Line label="Target" value={w.target} hint={w.corrected.target ? "set by admin" : undefined} />
                <Line label="Written by the deadline" value={w.onTime} hint={w.corrected.onTime ? "set by admin" : undefined} />
                <Line label="Written after it" value={w.late} hint="not counted" />
                <Line label="Deadline" value={s.writing_deadline ? when(s.writing_deadline) : "None set"} />
                {!w.corrected.lateMinutes && (
                  <Line
                    label="Reached the target"
                    value={w.reachedAt ? when(w.reachedAt) : "Not reached"}
                    bad={!w.reachedAt || (!!s.writing_deadline && w.reachedAt > s.writing_deadline)}
                  />
                )}
                <Line
                  label="Late by"
                  value={w.lateMinutes ? span(w.lateMinutes) : "—"}
                  bad={w.lateMinutes > 0}
                  hint={w.corrected.lateMinutes ? "set by admin" : undefined}
                />
                <div className="border-t border-line pt-1" />
                <Line label="Completion" value={`${fmt(Math.round(w.percent * 10) / 10)}`} />
                <Line label="Late" value={w.latePenalty ? `−${fmt(w.latePenalty)}` : "0"} bad={w.latePenalty > 0} />
                <Line label={`Rejected × ${w.rejected}`} hint={w.corrected.rejected ? "set by admin" : undefined} value={w.rejectedPenalty ? `−${fmt(w.rejectedPenalty)}` : "0"} bad={w.rejectedPenalty > 0} />
                <Line label={`Sent back × ${w.sentBack}`} value={w.sentBackPenalty ? `−${fmt(w.sentBackPenalty)}` : "0"} bad={w.sentBackPenalty > 0} />
                <Line label={`Fixed by admin × ${w.fixed}`} value={w.fixedPenalty ? `−${fmt(w.fixedPenalty)}` : "0"} bad={w.fixedPenalty > 0} />
                <Line
                  label="Fooled models"
                  hint={w.models.questions ? `fool rate ${Math.round(w.foolRate * 100)}% over ${w.models.questions} MCQ${w.models.questions === 1 ? "" : "s"}${w.models.questions < RULES.modelBonusFullAt ? `, scaled to ${w.models.questions}/${RULES.modelBonusFullAt}` : ""}` : "no model results for this sprint yet"}
                  value={w.modelBonus ? <span className="text-emerald-700 dark:text-emerald-400">+{fmt(w.modelBonus)}</span> : "0"}
                />
                <Line label="Writing score" value={<b className={tone(w.score)}>{fmt(w.score)}</b>} />
              </dl>
            </>
          ) : (
            <p className="text-sm text-muted">No writing target in this sprint.</p>
          )}
        </section>

        <section className={`${card} space-y-3 p-4`}>
          <h2 className="flex items-center gap-2 font-semibold">
            <CircleCheckBig className="h-4 w-4" aria-hidden="true" /> Checking
          </h2>
          {c ? (
            <>
              <PercentBar label="Done in time" Icon={CircleCheckBig} percent={c.percent} value={c.onTime} max={c.target} />
              {Object.values(c.corrected).some(Boolean) && (
                <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  The numbers marked “set by admin” were entered by hand because the app’s record doesn’t show what happened.
                  {showNote && c.note && !(w && Object.values(w.corrected).some(Boolean)) && <span className="mt-1 block">Admin’s note: {c.note}</span>}
                </p>
              )}
              <dl className="space-y-1 text-sm">
                <Line label="Checks given" value={c.target} />
                <Line label="Finished by the deadline" value={c.onTime} hint={c.corrected.onTime ? "set by admin" : undefined} />
                <Line label="Finished after it" value={c.late} hint="not counted" />
                <Line label="Deadline" value={s.checking_deadline ? when(s.checking_deadline) : "None set"} />
                <Line
                  label="Late by"
                  value={c.lateMinutes ? span(c.lateMinutes) : "—"}
                  bad={c.lateMinutes > 0}
                  hint={c.corrected.lateMinutes ? "set by admin" : undefined}
                />
                <div className="border-t border-line pt-1" />
                <Line label="Completion" value={`${fmt(Math.round(c.percent * 10) / 10)}`} />
                <Line label="Late" value={c.latePenalty ? `−${fmt(c.latePenalty)}` : "0"} bad={c.latePenalty > 0} />
                <Line label="Checking score" value={<b className={tone(c.score)}>{fmt(c.score)}</b>} />
              </dl>
            </>
          ) : (
            <p className="text-sm text-muted">{s.checking_start ? "No checks given in this sprint." : "Checking hasn't started yet."}</p>
          )}
        </section>
      </div>

      {w && (
        <section className={`${card} p-4`}>
          <h2 className="mb-3 font-semibold">Writing over time</h2>
          <WritingTimeline writtenAt={e.writtenAt} target={w.target} start={s.writing_started_at} deadline={s.writing_deadline} end={s.writing_end} />
        </section>
      )}

      <section className={`${card} p-4`}>
        <h2 className="mb-3 font-semibold">Quality</h2>
        <dl className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
          <Line label="Accepted" value={q.accepted} />
          <Line label="Flagged by checkers" value={q.flagged} />
          <Line label="Acceptance rate" value={pct(q.accepted, q.accepted + q.flagged)} hint="of the decided ones" />
          <Line label="Agreed with the setter" value={pct(q.matches, q.blind)} hint="blind answers" />
          <Line label="Time per check" value={seconds(q.avgSeconds)} />
        </dl>
      </section>
    </>
  );
}

function Overall({ entries, score, openSprints }: { entries: SprintEntry[]; score: number; openSprints: boolean }) {
  const sum = (f: (e: SprintEntry) => number) => entries.reduce((n, e) => n + f(e), 0);
  const accepted = sum((e) => e.quality.accepted);
  const flagged = sum((e) => e.quality.flagged);
  return (
    <>
      <p className="text-sm text-muted">
        The average of {entries.length} sprint score{entries.length === 1 ? "" : "s"}: ({entries.map((e) => fmt(e.result.score)).join(" + ")}) ÷ {entries.length} ={" "}
        <b className="text-foreground">{fmt(score)}</b>. Sprints not taken part in don&apos;t count either way.
      </p>
      {openSprints ? (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Sprint</th>
                <th className={th}>Writing</th>
                <th className={th}>Checking</th>
                <th className={th}>Late</th>
                <th className={th}>Rejected</th>
                <th className={th}>Sent back</th>
                <th className={th}>Fixed by admin</th>
                <th className={th}>Fooled models</th>
                <th className={`${th} text-right`}>Score</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => {
                const w = e.result.writing;
                const c = e.result.checking;
                const late = (w?.latePenalty ?? 0) + (c?.latePenalty ?? 0);
                return (
                  <tr key={e.sprint.id}>
                    <td className={td}>{e.sprint.name}</td>
                    <td className={`${td} tabular-nums`}>{w ? `${Math.round(w.percent)}% · ${w.onTime}/${w.target}` : "—"}</td>
                    <td className={`${td} tabular-nums`}>{c ? `${Math.round(c.percent)}% · ${c.onTime}/${c.target}` : "—"}</td>
                    <td className={`${td} tabular-nums`}>{late ? `−${fmt(late)}` : "—"}</td>
                    <td className={`${td} tabular-nums`}>{w?.rejected ? `${w.rejected} (−${fmt(w.rejectedPenalty)})` : "—"}</td>
                    <td className={`${td} tabular-nums`}>{w?.sentBack ? `${w.sentBack} (−${fmt(w.sentBackPenalty)})` : "—"}</td>
                    <td className={`${td} tabular-nums`}>{w?.fixed ? `${w.fixed} (−${fmt(w.fixedPenalty)})` : "—"}</td>
                    <td className={`${td} tabular-nums`}>{w?.models.questions ? `${Math.round(w.foolRate * 100)}% (+${fmt(w.modelBonus)})` : "—"}</td>
                    <td className={`${td} text-right font-semibold tabular-nums ${tone(e.result.score)}`}>{fmt(e.result.score)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Notice>Sprint by sprint scores are shown only to the person themselves and the admin, so names can&apos;t be followed between boards.</Notice>
      )}
      <section className={`${card} p-4`}>
        <h2 className="mb-3 font-semibold">Across these sprints</h2>
        <dl className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
          <Line label="Questions written in time" value={sum((e) => e.result.writing?.onTime ?? 0)} />
          <Line label="Checks finished in time" value={sum((e) => e.result.checking?.onTime ?? 0)} />
          <Line label="Accepted" value={accepted} />
          <Line label="Acceptance rate" value={pct(accepted, accepted + flagged)} />
          <Line label="Rejected by the admin" value={sum((e) => e.result.writing?.rejected ?? 0)} />
          <Line label="Sent back by the admin" value={sum((e) => e.result.writing?.sentBack ?? 0)} />
          <Line label="Fixed by the admin" value={sum((e) => e.result.writing?.fixed ?? 0)} />
          <Line
            label="Model answers that were wrong"
            value={pct(sum((e) => e.result.writing?.models.wrong ?? 0), sum((e) => e.result.writing?.models.answered ?? 0))}
          />
          <Line label="Agreed with the setter" value={pct(sum((e) => e.quality.matches), sum((e) => e.quality.blind))} />
          <Line label="Time late, in total" value={span(sum((e) => (e.result.writing?.lateMinutes ?? 0) + (e.result.checking?.lateMinutes ?? 0)))} />
        </dl>
      </section>
    </>
  );
}
