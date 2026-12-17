import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Meter } from "../ui/charts";
import { EXPERT, RULES, type ExpertScore } from "./score";

/** The query string for a board. */
export const boardQuery = (board: "overall" | number) => `?board=${board}`;

/** Times as the team reads them, in Dhaka, whatever the server's zone. */
export const when = (d: Date) =>
  d.toLocaleString("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** 135 → "2h 15m". */
export function span(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}

export const seconds = (s: number | null) => (s === null ? "—" : s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`);

export const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** A score's colour: green from 80, amber from 50, red below. */
export const tone = (score: number) => (score >= 80 ? "text-emerald-600 dark:text-emerald-400" : score >= 50 ? "text-amber-600 dark:text-amber-400" : "text-red-600 dark:text-red-400");
const bar = (percent: number) => (percent >= 100 ? "bg-emerald-500" : percent >= 50 ? "bg-accent" : "bg-red-500");

/** "Writing 77% · 58/75" with a bar. */
export function PercentBar({ label, Icon, percent, value, max }: { label: string; Icon: LucideIcon; percent: number | null; value?: number; max?: number }) {
  return (
    <span className="flex items-center gap-2 text-xs text-muted sm:w-60">
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="shrink-0 whitespace-nowrap tabular-nums">
        {label}{" "}
        {percent === null ? (
          <b className="text-foreground">—</b>
        ) : (
          <>
            <b className="text-foreground">{Math.round(percent)}%</b>
            {max !== undefined && ` · ${value}/${max}`}
          </>
        )}
      </span>
      {percent !== null && <Meter value={percent} max={100} color={bar(percent)} className="h-2 flex-1" />}
    </span>
  );
}

/** A small red chip for a penalty, e.g. "−12 late". */
export function Penalty({ points, children }: { points: number; children: ReactNode }) {
  if (points <= 0) return null;
  return (
    <span className="whitespace-nowrap rounded-full bg-red-500/10 px-2 py-0.5 text-xs font-medium tabular-nums text-red-700 dark:text-red-300">
      −{fmt(points)} {children}
    </span>
  );
}

/** A small green chip for bonus points, e.g. "+12 fooled models". */
export function Bonus({ points, children }: { points: number; children: ReactNode }) {
  if (points <= 0) return null;
  return (
    <span className="whitespace-nowrap rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-medium tabular-nums text-emerald-700 dark:text-emerald-300">
      +{fmt(points)} {children}
    </span>
  );
}

export function YouBadge() {
  return <span className="ml-2 rounded-full bg-accent px-2 py-0.5 align-middle text-xs font-semibold text-white">You</span>;
}

/** How a score is made, in a few lines. */
export function Rules() {
  return (
    <details className="text-sm text-muted">
      <summary className="cursor-pointer text-accent">How the score works</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        <li>
          <b className="text-foreground">Writing</b>: the share of your own target written by the writing deadline. Questions written after the
          deadline don&apos;t count.
        </li>
        <li>
          <b className="text-foreground">Checking</b>: the share of the checks given to you finished by the checking deadline.
        </li>
        <li>
          <b className="text-foreground">Late</b>: short of your target at the deadline costs {RULES.latePerBlock} point for every {RULES.lateBlockMinutes}{" "}
          minutes until you reach it or the stage ends (at most {RULES.lateCap} points per stage).
        </li>
        <li>
          <b className="text-foreground">Rejected</b>: {RULES.rejected} point for each question the admin rejects; <b className="text-foreground">sent back</b>:{" "}
          {RULES.sentBack} each time; <b className="text-foreground">fixed by admin</b>: {RULES.fixedByAdmin} for each question the admin had to
          correct themselves instead of sending it back.
        </li>
        <li>
          <b className="text-foreground">Fooled models</b>: up to {RULES.maxModelBonus} points on top of your writing score, from your fool
          rate, the average share of AI models that got each of your accepted MCQs wrong ({RULES.maxModelBonus} if every model got every one
          wrong, {RULES.maxModelBonus / 2} if half did). It&apos;s a rate, not a count, so description questions don&apos;t help or hurt it. With
          fewer than {RULES.modelBonusFullAt} MCQs answered by the models it&apos;s scaled down (5 MCQs earn half). Sprints the models haven&apos;t
          answered yet earn none.
        </li>
        <li>
          A sprint&apos;s score is {RULES.writingWeight * 100}% writing and {RULES.checkingWeight * 100}% checking. You&apos;re ranked in a sprint only if
          you both wrote and checked in it; a sprint where you did only one of them, or weren&apos;t in, doesn&apos;t count. The overall score is the
          average of the closed sprints you&apos;re ranked in. Expert sprints are scored their own way and aren&apos;t part of it.
        </li>
      </ul>
    </details>
  );
}

export function Line({ label, value, hint, bad }: { label: string; value: ReactNode; hint?: string; bad?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">
        {label}
        {hint && <span className="text-xs"> ({hint})</span>}
      </dt>
      <dd className={`font-medium tabular-nums ${bad ? "text-red-600 dark:text-red-400" : ""}`}>{value}</dd>
    </div>
  );
}

/**
 * Questions written over time: the running count against the target, with the
 * deadline marked and the time past it shaded. Points past the deadline didn't count.
 */
export function WritingTimeline({ writtenAt, target, start, deadline, end }: { writtenAt: Date[]; target: number; start: Date | null; deadline: Date | null; end: Date }) {
  const W = 640, H = 220, L = 36, R = 12, T = 12, B = 28;
  const first = start ?? writtenAt[0] ?? end;
  const last = Math.max(end.getTime(), writtenAt.at(-1)?.getTime() ?? 0, deadline?.getTime() ?? 0);
  const t0 = first.getTime();
  const range = Math.max(1, last - t0);
  const top = Math.max(target, writtenAt.length, 1);
  const x = (t: number) => L + ((t - t0) / range) * (W - L - R);
  const y = (n: number) => H - B - (n / top) * (H - T - B);
  let path = `M${x(t0)},${y(0)}`;
  writtenAt.forEach((d, i) => (path += ` H${x(d.getTime())} V${y(i + 1)}`));
  path += ` H${x(end.getTime())}`;
  const dl = deadline ? x(deadline.getTime()) : null;
  const onTime = deadline ? writtenAt.filter((d) => d <= deadline).length : writtenAt.length;
  return (
    <figure>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full text-muted"
        role="img"
        aria-label={`${writtenAt.length} questions written, ${onTime} by the deadline, against a target of ${target}`}
      >
        {dl !== null && <rect x={dl} y={T} width={Math.max(0, W - R - dl)} height={H - T - B} className="fill-red-500/10" />}
        <line x1={L} x2={W - R} y1={H - B} y2={H - B} className="stroke-line" />
        <line x1={L} x2={W - R} y1={y(target)} y2={y(target)} className="stroke-emerald-500" strokeDasharray="5 4" />
        <text x={L + 4} y={y(target) - 4} className="fill-emerald-600 text-[11px] dark:fill-emerald-400">target {target}</text>
        {dl !== null && (
          <>
            <line x1={dl} x2={dl} y1={T} y2={H - B} className="stroke-red-500" strokeWidth={1.5} />
            <text x={dl - 4} y={T + 12} textAnchor="end" className="fill-red-600 text-[11px] dark:fill-red-400">deadline</text>
          </>
        )}
        <path d={path} fill="none" className="stroke-accent" strokeWidth={2} />
        {deadline &&
          writtenAt.map((d, i) =>
            d > deadline ? <circle key={i} cx={x(d.getTime())} cy={y(i + 1)} r={2.5} className="fill-red-500" /> : null,
          )}
        {[0, top].map((n) => (
          <text key={n} x={L - 6} y={y(n) + 4} textAnchor="end" className="fill-current text-[11px]">{n}</text>
        ))}
        <text x={L} y={H - 8} className="fill-current text-[11px]">{when(first)}</text>
        <text x={W - R} y={H - 8} textAnchor="end" className="fill-current text-[11px]">{when(new Date(last))}</text>
      </svg>
      <figcaption className="mt-1 text-xs text-muted">
        Running count of questions written. Red dots came after the deadline and don&apos;t count.
      </figcaption>
    </figure>
  );
}

/** How an expert sprint is scored, in a few lines. */
export function ExpertRules() {
  return (
    <details className="text-sm text-muted">
      <summary className="cursor-pointer text-accent">How the score works in an expert sprint</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        <li>
          Points come only from <b className="text-foreground">AI models fooled</b>: each model that gets one of your accepted questions wrong
          earns you points. Nothing else counts: no targets, deadlines or penalties.
        </li>
        <li>
          A fooled model is worth up to {EXPERT.pointsPerModel} points: {EXPERT.pointsPerModel} × how often that model was right on the
          question&apos;s type before this sprint. Fooling a model on a type it gets right 95% of the time earns{" "}
          {fmt(EXPERT.pointsPerModel * 0.95)}; on a type where it&apos;s already right only 40% of the time, {fmt(EXPERT.pointsPerModel * 0.4)}.
          So finding a new weak spot pays more than piling onto a known one.
        </li>
        <li>
          Only questions the checkers accepted count, so a question with a wrong answer earns nothing. Description questions aren&apos;t
          allowed, since the models&apos; answers to them can&apos;t be marked.
        </li>
        <li>
          The models answer once writing is over, so points appear after that. Expert sprints aren&apos;t part of the overall standings.
        </li>
      </ul>
    </details>
  );
}

/** "Fooled 23 of 40 model answers · 5 questions", with a bar. */
export function ExpertBar({ e }: { e: ExpertScore | undefined }) {
  if (!e?.answers) {
    return <span className="text-xs text-muted sm:w-72">No model answers on accepted questions yet</span>;
  }
  const percent = (e.fooled / e.answers) * 100;
  return (
    <span className="flex items-center gap-2 text-xs text-muted sm:w-72">
      <span className="shrink-0 whitespace-nowrap tabular-nums">
        Fooled <b className="text-foreground">{e.fooled}</b> of {e.answers} model answers · {e.questions} question{e.questions === 1 ? "" : "s"}
      </span>
      <Meter value={percent} max={100} color="bg-violet-500" className="h-2 flex-1" />
    </span>
  );
}
