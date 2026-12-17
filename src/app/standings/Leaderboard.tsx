import { CircleCheckBig, PenLine, Trophy } from "lucide-react";
import Link from "next/link";
import { card, link } from "../ui/styles";
import { playerSummary, type Board } from "./board";
import { boardQuery, Bonus, ExpertBar, fmt, Penalty, PercentBar, tone } from "./parts";
import RealNamesToggle from "./RealNamesToggle";

/**
 * A board as a compact ranked list, for pages other than the standings (the
 * admin's overview). Names are real only when `showNames` (see realNames); with
 * `toggle`, the admin's switch for them sits in the header.
 */
export default function Leaderboard({ board, showNames, toggle, limit }: { board: Board; showNames: boolean; toggle?: boolean; limit?: number }) {
  const overall = board.id === "overall";
  const expert = board.sprint?.kind === "expert";
  const shown = limit ? board.players.slice(0, limit) : board.players;
  const query = boardQuery(board.id);
  return (
    <section className={`${card} p-5`}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="flex items-center gap-2 font-medium">
          <Trophy className="h-4 w-4 text-amber-500" aria-hidden="true" /> Leaderboard · {board.title}
        </h2>
        <span className="flex flex-wrap items-center gap-3">
          {toggle && <RealNamesToggle on={showNames} />}
          <Link href={`/standings${query}`} className={`${link} text-sm`}>
            Full standings{limit && board.players.length > limit ? ` (all ${board.players.length})` : ""}
          </Link>
        </span>
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-muted">
          {overall
            ? "No one has both written and checked in a closed sprint yet, so there's no overall board."
            : expert ? "No experts in this sprint yet." : "No one is ranked in this sprint yet: you need to both write and check in it."}
        </p>
      ) : (
        <ol className="divide-y divide-line">
          {shown.map((p) => {
            const s = playerSummary(p, overall);
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
                <span className="w-6 shrink-0 text-center font-bold tabular-nums text-muted">{p.rank}</span>
                <Link href={`/standings/${p.key}${query}`} className="min-w-[8rem] flex-1 font-medium hover:text-accent hover:underline">
                  {showNames ? p.realName : p.name}
                  {overall && <span className="ml-2 text-xs font-normal text-muted">{p.entries.length} sprint{p.entries.length === 1 ? "" : "s"}</span>}
                </Link>
                {expert ? (
                  <ExpertBar e={s.expert} />
                ) : (
                  <>
                    <PercentBar label="Writing" Icon={PenLine} percent={s.writing} value={s.w?.onTime} max={s.w?.target} />
                    <PercentBar label="Checking" Icon={CircleCheckBig} percent={s.checking} value={s.c?.onTime} max={s.c?.target} />
                    <span className="flex flex-wrap gap-1 sm:w-36">
                      <Penalty points={s.late}>late</Penalty>
                      <Penalty points={s.rejected}>rejected</Penalty>
                      <Penalty points={s.sentBack}>sent back</Penalty>
                      <Penalty points={s.fixed}>fixed by admin</Penalty>
                      <Bonus points={s.modelBonus}>fooled models</Bonus>
                    </span>
                  </>
                )}
                <span className={`ml-auto w-12 text-right font-bold tabular-nums ${expert ? "" : tone(p.score)}`}>{fmt(p.score)}</span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
