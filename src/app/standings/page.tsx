import { Award, CircleCheckBig, Eye, EyeOff, Medal, PenLine, Trophy } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { standingsData } from "@/server/pages";
import { Notice, PageHeader, StatusBadge } from "../ui/components";
import { buttonSecondary, card, icon } from "../ui/styles";
import { buildBoard, pickBoard, type Board, type Player } from "./board";
import { boardQuery, fmt, Penalty, PercentBar, Rules, tone, YouBadge } from "./parts";

/** Gold, silver and bronze for the podium. */
const PLACES = [
  { Icon: Trophy, color: "text-amber-500", ring: "border-amber-400/60 bg-amber-400/10", label: "1st" },
  { Icon: Medal, color: "text-slate-400", ring: "border-slate-400/60 bg-slate-400/10", label: "2nd" },
  { Icon: Award, color: "text-orange-700 dark:text-orange-400", ring: "border-orange-600/50 bg-orange-600/10", label: "3rd" },
];

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** A player's writing and checking percentages, and their penalties, on this board. */
function summary(p: Player, overall: boolean) {
  const w = p.entries.map((e) => e.result.writing).filter((x) => x !== null);
  const c = p.entries.map((e) => e.result.checking).filter((x) => x !== null);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  return {
    writing: avg(w.map((x) => x.percent)),
    checking: avg(c.map((x) => x.percent)),
    // On a sprint board, the counts behind the percentages.
    w: overall ? undefined : w[0],
    c: overall ? undefined : c[0],
    late: sum(w.map((x) => x.latePenalty)) + sum(c.map((x) => x.latePenalty)),
    rejected: sum(w.map((x) => x.rejectedPenalty)),
    sentBack: sum(w.map((x) => x.sentBackPenalty)),
  };
}

export default async function Standings({ searchParams }: PageProps<"/standings">) {
  const [{ me, facts }, params] = await Promise.all([standingsData(), searchParams]);
  if (!me) redirect("/login");
  // Real names leave the server only for an admin who asks for them.
  const isAdmin = me.role === "admin";
  const showNames = isAdmin && params.names === "1";
  const boardId = pickBoard(facts, params.board);
  const board = buildBoard(facts, boardId)!;
  const overall = board.id === "overall";
  const ranked = board.players.map((p) => ({ ...p, shown: showNames ? p.realName : p.name, isMe: p.id === me.id, ...summary(p, overall) }));
  const tabs: { id: Board["id"]; label: string }[] = [{ id: "overall", label: "Overall" }, ...facts.sprints.map((s) => ({ id: s.id, label: s.name }))];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Standings"
        sub={
          <span className="flex flex-wrap items-center gap-2">
            {board.sprint ? (
              <>
                {board.sprint.name} <StatusBadge status={board.sprint.status} />
              </>
            ) : (
              "Every closed sprint, averaged"
            )}
            <span>· Everyone plays under a random name that changes every sprint.</span>
          </span>
        }
        actions={
          isAdmin ? (
            <Link href={`/standings${boardQuery(board.id, !showNames)}`} className={buttonSecondary}>
              {showNames ? <EyeOff className={icon} aria-hidden="true" /> : <Eye className={icon} aria-hidden="true" />}
              {showNames ? "Hide real names" : "Show real names"}
            </Link>
          ) : undefined
        }
      />

      <nav aria-label="Boards" className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <Link
            key={t.id}
            href={`/standings${boardQuery(t.id, showNames)}`}
            aria-current={t.id === board.id ? "page" : undefined}
            className={`rounded-full border px-3 py-1 text-sm ${t.id === board.id ? "border-accent bg-accent text-white" : "border-line hover:border-accent"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      <Rules />

      {ranked.length === 0 ? (
        <Notice>{overall ? "No sprint has closed yet. The overall board fills in once one does." : "No one has anything to do in this sprint yet."}</Notice>
      ) : (
        <>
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
                    <Link href={`/standings/${p.key}${boardQuery(board.id, showNames)}`} className="hover:underline">
                      {p.shown}
                    </Link>
                    {p.isMe && <YouBadge />}
                  </div>
                  <div className={`text-2xl font-bold tabular-nums ${tone(p.score)}`}>{fmt(p.score)}</div>
                  <div className="text-xs text-muted">
                    {p.writing !== null && `Writing ${Math.round(p.writing)}%`}
                    {p.writing !== null && p.checking !== null && " · "}
                    {p.checking !== null && `Checking ${Math.round(p.checking)}%`}
                    {overall && ` · ${p.entries.length} sprint${p.entries.length === 1 ? "" : "s"}`}
                  </div>
                </li>
              );
            })}
          </ol>

          <ol className={`${card} divide-y divide-line`}>
            {ranked.map((p) => (
              <li key={p.id} className={`p-4 ${p.isMe ? "bg-accent/5" : ""}`}>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                  <span className="w-8 shrink-0 text-center text-lg font-bold tabular-nums text-muted">
                    <span className="sr-only">Rank </span>
                    {p.rank}
                  </span>
                  <span className="min-w-[8rem] flex-1">
                    <Link href={`/standings/${p.key}${boardQuery(board.id, showNames)}`} className="font-medium hover:text-accent hover:underline">
                      {p.shown}
                    </Link>
                    {p.isMe && <YouBadge />}
                    {overall && <span className="block text-xs text-muted">{p.entries.length} sprint{p.entries.length === 1 ? "" : "s"}</span>}
                  </span>
                  <span className="w-full sm:w-auto">
                    <PercentBar label="Writing" Icon={PenLine} percent={p.writing} value={p.w?.onTime} max={p.w?.target} />
                  </span>
                  <span className="w-full sm:w-auto">
                    <PercentBar label="Checking" Icon={CircleCheckBig} percent={p.checking} value={p.c?.onTime} max={p.c?.target} />
                  </span>
                  <span className="flex flex-wrap gap-1 sm:w-36">
                    <Penalty points={p.late}>late</Penalty>
                    <Penalty points={p.rejected}>rejected</Penalty>
                    <Penalty points={p.sentBack}>sent back</Penalty>
                  </span>
                  <span className={`ml-auto w-14 text-right text-lg font-bold tabular-nums ${tone(p.score)}`}>{fmt(p.score)}</span>
                </div>
              </li>
            ))}
          </ol>
          <p className="text-xs text-muted">
            {overall ? "Overall penalties are the totals across sprints. " : ""}Click a name for the full breakdown.
          </p>
        </>
      )}
    </div>
  );
}
