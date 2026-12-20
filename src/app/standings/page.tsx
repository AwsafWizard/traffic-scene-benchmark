import { Award, CircleCheckBig, Medal, PenLine, Trophy } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { standingsData } from "@/server/pages";
import { Notice, PageHeader, StatusBadge } from "../ui/components";
import { card } from "../ui/styles";
import { buildBoard, pickBoard, playerSummary, type Board } from "./board";
import { LiveRefresh, RankList } from "./Live";
import RankedPicker from "./RankedPicker";
import RealNamesToggle from "./RealNamesToggle";
import { showRealNames } from "./realNames";
import { boardQuery, Bonus, ExpertBar, ExpertRules, fmt, Penalty, PercentBar, Rules, tone, YouBadge } from "./parts";

/** Gold, silver and bronze for the podium. */
const PLACES = [
  { Icon: Trophy, color: "text-amber-500", ring: "border-amber-400/60 bg-amber-400/10", label: "1st" },
  { Icon: Medal, color: "text-slate-400", ring: "border-slate-400/60 bg-slate-400/10", label: "2nd" },
  { Icon: Award, color: "text-orange-700 dark:text-orange-400", ring: "border-orange-600/50 bg-orange-600/10", label: "3rd" },
];

export default async function Standings({ searchParams }: PageProps<"/standings">) {
  const [{ me, facts, version }, params] = await Promise.all([standingsData(), searchParams]);
  if (!me) redirect("/login");
  // Baseliners only answer the baseline questions; the standings are the annotators'.
  if (me.role === "baseliner") redirect("/baseline");
  // Real names leave the server only for an admin who asks for them.
  const isAdmin = me.role === "admin";
  const showNames = await showRealNames(me.role);
  const boardId = pickBoard(facts, params.board);
  const board = buildBoard(facts, boardId)!;
  const overall = board.id === "overall";
  // An expert sprint's score is points, not a percentage: no green/amber/red.
  const expert = board.sprint?.kind === "expert";
  const scoreTone = (score: number) => (expert ? "" : tone(score));
  const ranked = board.players.map((p) => ({ ...p, shown: showNames ? p.realName : p.name, isMe: p.id === me.id, ...playerSummary(p, overall) }));
  // The podium holds three; anyone else on the last place shown is counted under it.
  const sharing = (rank: number) => ranked.filter((p) => p.rank === rank).length;
  const podium = ranked.slice(0, 3).filter((p) => p.rank <= 3);
  const cut = podium.at(-1)?.rank ?? 0;
  const left = sharing(cut) - podium.filter((p) => p.rank === cut).length;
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
              "Closed standard sprints where each person both wrote and checked, averaged"
            )}
            <span>· Everyone plays under a random name that changes every sprint.</span>
          </span>
        }
        actions={isAdmin ? <RealNamesToggle on={showNames} /> : undefined}
      />

      <nav aria-label="Boards" className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <Link
            key={t.id}
            href={`/standings${boardQuery(t.id)}`}
            aria-current={t.id === board.id ? "page" : undefined}
            className={`rounded-full border px-3 py-1 text-sm ${t.id === board.id ? "border-accent bg-accent text-white" : "border-line hover:border-accent"}`}
          >
            {t.label}
          </Link>
        ))}
        <span className="ml-auto self-center">
          <LiveRefresh version={version} />
        </span>
      </nav>

      {expert ? <ExpertRules /> : <Rules />}
      {isAdmin && <RankedPicker users={facts.users.filter((u) => u.active)} />}

      {ranked.length === 0 ? (
        <Notice>
          {overall
            ? "No one has both written and checked in a closed sprint yet. The overall board fills in once someone has."
            : expert ? "No experts in this sprint yet." : "No one is ranked in this sprint yet: you need to both write and check in it."}
        </Notice>
      ) : (
        <>
          {/*
            Podium: on wide screens 2nd, 1st, 3rd, with first place raised. Medals and labels follow
            the rank, not the position, so people on equal scores share a place, as in the list.
          */}
          <ol className="grid gap-3 sm:grid-cols-3 sm:items-end">
            {podium.map((p, i) => {
              const place = PLACES[p.rank - 1];
              const tied = sharing(p.rank) > 1;
              return (
                <li
                  key={p.id}
                  className={`rounded-xl border ${place.ring} space-y-2 p-4 text-center ${p.rank === 1 ? "sm:pb-8 sm:pt-6" : ""} ${i === 0 ? "sm:order-2" : i === 1 ? "sm:order-1" : "sm:order-3"}`}
                >
                  <place.Icon className={`mx-auto h-8 w-8 ${place.color}`} aria-hidden="true" />
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted">{tied ? `Tied ${place.label}` : place.label}</div>
                  <div className="text-lg font-semibold">
                    <Link href={`/standings/${p.key}${boardQuery(board.id)}`} className="hover:underline">
                      {p.shown}
                    </Link>
                    {p.isMe && <YouBadge />}
                  </div>
                  <div className={`text-2xl font-bold tabular-nums ${scoreTone(p.score)}`}>{fmt(p.score)}{expert && <span className="text-sm font-normal text-muted"> pts</span>}</div>
                  <div className="text-xs text-muted">
                    {p.expert && (p.expert.answers ? `Fooled ${p.expert.fooled} of ${p.expert.answers} model answers` : "No model answers yet")}
                    {p.writing !== null && `Writing ${Math.round(p.writing)}%`}
                    {p.writing !== null && p.checking !== null && " · "}
                    {p.checking !== null && `Checking ${Math.round(p.checking)}%`}
                    {overall && ` · ${p.entries.length} sprint${p.entries.length === 1 ? "" : "s"}`}
                  </div>
                </li>
              );
            })}
          </ol>
          {left > 0 && (
            <p className="-mt-3 text-center text-xs text-muted">
              and {left} more tied {PLACES[cut - 1].label}, in the list below
            </p>
          )}

          <RankList className={`${card} divide-y divide-line`}>
            {ranked.map((p) => (
              <li key={p.id} data-rank-key={p.id} className={`p-4 ${p.isMe ? "bg-accent/5" : ""}`}>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                  <span className="w-8 shrink-0 text-center text-lg font-bold tabular-nums text-muted">
                    <span className="sr-only">Rank </span>
                    {p.rank}
                  </span>
                  <span className="min-w-[8rem] flex-1">
                    <Link href={`/standings/${p.key}${boardQuery(board.id)}`} className="font-medium hover:text-accent hover:underline">
                      {p.shown}
                    </Link>
                    {p.isMe && <YouBadge />}
                    {overall && <span className="block text-xs text-muted">{p.entries.length} sprint{p.entries.length === 1 ? "" : "s"}</span>}
                  </span>
                  {expert ? (
                    <span className="w-full sm:w-auto">
                      <ExpertBar e={p.expert} />
                    </span>
                  ) : (
                    <>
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
                        <Penalty points={p.fixed}>fixed by admin</Penalty>
                        <Bonus points={p.modelBonus}>fooled models</Bonus>
                      </span>
                    </>
                  )}
                  <span className={`ml-auto w-14 text-right text-lg font-bold tabular-nums ${scoreTone(p.score)}`}>{fmt(p.score)}</span>
                </div>
              </li>
            ))}
          </RankList>
          <p className="text-xs text-muted">
            {overall ? "Overall penalties and bonuses are the totals across sprints. " : ""}Click a name for the full breakdown.
          </p>
        </>
      )}
    </div>
  );
}
