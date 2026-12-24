"use client";

import { useState } from "react";
import { isClear, linkWords, pText, secondsText, type Correlation, type TimeFit } from "@/server/humanAnalysis";
import { card } from "../../ui/styles";

export type Kind = "baseliner" | "annotator";

/** One colour per kind of person, on every chart. Checked for colour-blind readers on both surfaces. */
const FILL: Record<Kind, string> = {
  baseliner: "fill-[#2d5bd7] dark:fill-[#5b86f0]",
  annotator: "fill-[#eb6834] dark:fill-[#d95926]",
};
const STROKE: Record<Kind, string> = {
  baseliner: "stroke-[#2d5bd7] dark:stroke-[#5b86f0]",
  annotator: "stroke-[#eb6834] dark:stroke-[#d95926]",
};
const SWATCH: Record<Kind, string> = {
  baseliner: "bg-[#2d5bd7] dark:bg-[#5b86f0]",
  annotator: "bg-[#eb6834] dark:bg-[#d95926]",
};
export const KIND_NAME: Record<Kind, string> = { baseliner: "Baseliners", annotator: "Annotators" };

export function KindLegend() {
  return (
    <div className="flex gap-4 text-xs text-muted">
      {(["baseliner", "annotator"] as const).map((k) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${SWATCH[k]}`} /> {KIND_NAME[k]}
        </span>
      ))}
    </div>
  );
}

interface Dot {
  key: string;
  kind: Kind;
  x: number;
  y: number;
  /** Written beside the dot. */
  label?: string;
  tip: string;
}
interface Line {
  /** Whose fit it is; grey when it's across everyone. */
  kind?: Kind;
  /** The link isn't clear, so the line could easily be chance: drawn faint. */
  faint: boolean;
  points: { x: number; y: number }[];
}

const W = 360;
const H = 230;
const BOX = { left: 38, right: 10, top: 10, bottom: 38 };
const TIMES = [1, 2, 3, 5, 10, 15, 20, 30, 60, 120, 300, 600];

/** Seconds along the bottom (each step multiplies, so quick answers aren't squashed together), share right up the side. */
function Plot({ name, dots, lines, times, floor = 0 }: { name: string; dots: Dot[]; lines: Line[]; times: [number, number]; floor?: number }) {
  const [on, setOn] = useState<string | null>(null);
  const [lo, hi] = times.map(Math.log);
  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
  // Rounded: the server's and the browser's logarithms differ in the last digit, which React would report.
  const round = (v: number) => Math.round(v * 10) / 10;
  const px = (s: number) => round(BOX.left + ((clamp(Math.log(s), lo, hi) - lo) / (hi - lo)) * (W - BOX.left - BOX.right));
  const py = (p: number) => round(H - BOX.bottom - ((clamp(p, floor, 1) - floor) / (1 - floor)) * (H - BOX.top - BOX.bottom));
  const shares = [0, 0.25, 0.5, 0.75, 1].map((f) => floor + f * (1 - floor));

  // A tick is skipped when it would run into the one before it.
  const ticks: number[] = [];
  for (const t of TIMES) {
    if (t < times[0] || t > times[1]) continue;
    if (ticks.length === 0 || px(t) - px(ticks[ticks.length - 1]) >= 34) ticks.push(t);
  }
  // So is a name that would run into another name; its dot still says who it is.
  const names: { key: string; text: string; x: number; y: number; end: boolean }[] = [];
  for (const d of dots) {
    if (!d.label) continue;
    const width = d.label.length * 5.6;
    const options = [
      { x: px(d.x) + 8, y: py(d.y) + 3.5, end: false },
      { x: px(d.x) - 8, y: py(d.y) + 3.5, end: true },
    ];
    const left = (o: { x: number; end: boolean }, w: number) => (o.end ? o.x - w : o.x);
    const spot = options.find((o) => {
      const a = left(o, width);
      return (
        a >= BOX.left && a + width <= W &&
        !names.some((n) => {
          const b = left(n, n.text.length * 5.6);
          return Math.abs(n.y - o.y) < 11 && a < b + n.text.length * 5.6 + 3 && b < a + width + 3;
        }) &&
        !dots.some((e) => e.key !== d.key && Math.abs(py(e.y) + 3.5 - o.y) < 9 && px(e.x) + 5 > a && px(e.x) - 5 < a + width)
      );
    });
    if (spot) names.push({ key: d.key, text: d.label, ...spot });
  }
  const shown = dots.find((d) => d.key === on);

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label={name} className="block w-full">
        {shares.map((p) => (
          <g key={p}>
            <line x1={BOX.left} x2={W - BOX.right} y1={py(p)} y2={py(p)} className="stroke-line" strokeWidth={1} />
            <text x={BOX.left - 6} y={py(p) + 3.5} textAnchor="end" className="fill-muted text-[10px] tabular-nums">{Math.round(p * 100)}%</text>
          </g>
        ))}
        {ticks.map((t) => (
          <text key={t} x={px(t)} y={H - BOX.bottom + 14} textAnchor={px(t) > W - BOX.right - 12 ? "end" : "middle"} className="fill-muted text-[10px] tabular-nums">{secondsText(t)}</text>
        ))}
        <text x={(BOX.left + W - BOX.right) / 2} y={H - 6} textAnchor="middle" className="fill-muted text-[10px]">Time on the question</text>
        {lines.map((l) => (
          <polyline
            key={l.kind ?? "all"}
            points={l.points.map((p) => `${px(p.x)},${py(p.y)}`).join(" ")}
            className={l.kind ? STROKE[l.kind] : "stroke-muted"}
            opacity={l.faint ? 0.4 : 1}
            fill="none" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
          />
        ))}
        {dots.map((d) => (
          <g
            key={d.key}
            tabIndex={0}
            role="img"
            aria-label={d.tip}
            className="cursor-default outline-none"
            onMouseEnter={() => setOn(d.key)}
            onMouseLeave={() => setOn(null)}
            onFocus={() => setOn(d.key)}
            onBlur={() => setOn(null)}
          >
            <circle cx={px(d.x)} cy={py(d.y)} r={12} fill="transparent" />
            <circle cx={px(d.x)} cy={py(d.y)} r={on === d.key ? 6 : 4.5} strokeWidth={1.5} className={`${FILL[d.kind]} stroke-surface`} />
          </g>
        ))}
        {names.map((n) => (
          <text key={n.key} x={n.x} y={n.y} textAnchor={n.end ? "end" : "start"} className="pointer-events-none fill-foreground text-[10px]">{n.text}</text>
        ))}
      </svg>
      {shown && (
        <div
          className="pointer-events-none absolute z-10 w-max max-w-52 rounded-md border border-line bg-surface px-2 py-1 text-xs shadow-md"
          style={{
            left: `${(px(shown.x) / W) * 100}%`,
            top: `${(py(shown.y) / H) * 100}%`,
            transform: `translate(${px(shown.x) > W * 0.7 ? "-100%" : px(shown.x) < W * 0.3 ? "0" : "-50%"}, ${py(shown.y) < H * 0.35 ? "12px" : "calc(-100% - 10px)"})`,
          }}
        >
          {shown.tip}
        </div>
      )}
    </div>
  );
}

const share = (right: number, n: number) => `${Math.round((right / n) * 100)}%`;

function LinkLine({ kind, link, n, named }: { kind: Kind; link: Correlation | null; n: number; named: boolean }) {
  return (
    <p className="flex items-baseline gap-1.5">
      {named && <span role="img" aria-label={KIND_NAME[kind]} className={`h-2 w-2 shrink-0 rounded-full ${SWATCH[kind]}`} />}
      <span>
        {linkWords(link)}
        <span className="text-muted"> · {link && `r = ${link.r.toFixed(2)}, ${pText(link.p)}, `}{n.toLocaleString()} answers</span>
      </span>
    </p>
  );
}

/** Time against accuracy for one type (or all), a set of dots and a curve for each kind of person. */
export function TimeCard({ title, fits }: { title: string; fits: { kind: Kind; fit: TimeFit }[] }) {
  const drawn = fits.filter((f) => f.fit.dots.length > 0);
  const named = fits.length > 1;
  return (
    <figure className={`${card} flex flex-col gap-2 p-4`}>
      <figcaption className="text-sm font-medium">{title}</figcaption>
      {drawn.length === 0 ? (
        <p className="flex flex-1 items-center justify-center py-12 text-sm text-muted">Too few answers for a chart ({fits.reduce((a, f) => a + f.fit.n, 0)}).</p>
      ) : (
        <Plot
          name={`${title}: share right against time on the question`}
          times={[3, 300]}
          dots={drawn.flatMap(({ kind, fit }) =>
            fit.dots.map((d, i) => ({
              key: `${kind}-${i}`,
              kind,
              x: d.seconds,
              y: d.right / d.n,
              tip: `${named ? `${KIND_NAME[kind]}, ` : ""}${secondsText(d.from)} to ${secondsText(d.to)}: ${share(d.right, d.n)} right (${d.right}/${d.n})`,
            })),
          )}
          lines={drawn.filter((f) => f.fit.curve.length > 0).map(({ kind, fit }) => ({ kind, faint: !isClear(fit.link), points: fit.curve.map((c) => ({ x: c.s, y: c.p })) }))}
        />
      )}
      <div className="space-y-1 text-xs">
        {fits.map(({ kind, fit }) => <LinkLine key={kind} kind={kind} link={fit.link} n={fit.n} named={named} />)}
      </div>
      {drawn.length > 0 && (
        <details className="text-xs">
          <summary className="w-fit cursor-pointer select-none text-accent hover:underline">Numbers</summary>
          <table className="mt-1.5 w-full tabular-nums">
            <thead className="text-left text-muted">
              <tr>{named && <th className="font-normal">Who</th>}<th className="font-normal">Time</th><th className="text-right font-normal">Right</th></tr>
            </thead>
            <tbody>
              {drawn.flatMap(({ kind, fit }) =>
                fit.dots.map((d, i) => (
                  <tr key={`${kind}-${i}`}>
                    {named && <td>{KIND_NAME[kind]}</td>}
                    <td>{secondsText(d.from)} to {secondsText(d.to)}</td>
                    <td className="text-right">{share(d.right, d.n)} ({d.right}/{d.n})</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </details>
      )}
    </figure>
  );
}

export interface PersonDot {
  id: string;
  name: string;
  /** Short name written beside the dot. */
  label: string;
  kind: Kind;
  seconds: number;
  right: number;
  n: number;
}

/** Everyone as one dot: their median time against their score, with a straight fit through the dots. */
export function PeopleCard({ people, link, line }: { people: PersonDot[]; link: Correlation | null; line: { x: number; y: number }[] }) {
  const seconds = people.map((p) => p.seconds);
  const lowest = Math.min(1, ...people.map((p) => p.right / p.n));
  const floor = Math.max(0, Math.floor(lowest * 10 - 0.5) / 10);
  return (
    <figure className={`${card} flex flex-col gap-2 p-4`}>
      <figcaption className="text-sm font-medium">Each person</figcaption>
      {people.length === 0 ? (
        <p className="flex flex-1 items-center justify-center py-12 text-sm text-muted">Nobody has enough answers yet.</p>
      ) : (
          <Plot
            name="Each person's score against their median time on a question"
            times={[Math.min(...seconds) / 1.25, Math.max(...seconds) * 1.25]}
            floor={floor}
            dots={people.map((p) => ({
              key: p.id, kind: p.kind, x: p.seconds, y: p.right / p.n, label: p.label,
              tip: `${p.name}: ${share(p.right, p.n)} right, median ${secondsText(p.seconds)} (${p.n} answers)`,
            }))}
            lines={line.length ? [{ faint: !isClear(link), points: line }] : []}
          />
      )}
      <p className="text-xs">
        {linkWords(link)}
        <span className="text-muted"> · {link && `r = ${link.r.toFixed(2)}, ${pText(link.p)}, `}{people.length} people with 20 or more answers</span>
      </p>
    </figure>
  );
}
