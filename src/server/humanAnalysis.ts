/**
 * The human baseline's numbers, worked out from everyone's answers: scores by type and
 * subtype, and how time spent relates to being right. Pure, with no server imports, so
 * the tests and client components can use it. The rows come from server/baseline.
 */

/** One person's answers in one subtype: `ok[i]` is 1 if answer i was right, `s[i]` its seconds. */
export interface AnswerCell {
  user_id: string;
  subtype_id: number;
  ok: number[];
  s: (number | null)[];
}

export interface Answer {
  ok: boolean;
  s: number | null;
}

export interface SubtypeRow {
  id: number;
  code: string;
  name: string;
  category_id: number;
  category_code: string;
  category_name: string;
}

export interface Tally {
  right: number;
  n: number;
}

export const answersOf = (cells: AnswerCell[]): Answer[] =>
  cells.flatMap((c) => c.ok.map((ok, i) => ({ ok: ok === 1, s: c.s[i] })));

export const tally = (cells: AnswerCell[]): Tally => ({
  right: cells.reduce((a, c) => a + c.ok.reduce((x, y) => x + y, 0), 0),
  n: cells.reduce((a, c) => a + c.ok.length, 0),
});

/** The value a share `q` of the way through the sorted numbers, or null for none. */
export function quantile(values: number[], q: number): number | null {
  if (values.length === 0) return null;
  const v = [...values].sort((a, b) => a - b);
  const at = (v.length - 1) * q;
  const lo = Math.floor(at);
  return v[lo] + (v[Math.min(lo + 1, v.length - 1)] - v[lo]) * (at - lo);
}

export const medianSeconds = (answers: Answer[]) =>
  quantile(answers.flatMap((a) => (a.s === null ? [] : [a.s])), 0.5);

/** The 95% range for a score (Wilson), as shares from 0 to 1. */
export function likelyRange({ right, n }: Tally): [number, number] | null {
  if (n === 0) return null;
  const z = 1.96;
  const p = right / n;
  const mid = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

function groupBy<T>(items: T[], key: (item: T) => number): Map<number, T[]> {
  const groups = new Map<number, T[]>();
  for (const item of items) {
    const k = key(item);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(item);
  }
  return groups;
}

// By type and subtype ---------------------------------------------------------------------------

export interface BreakdownRow {
  id: number;
  code: string;
  name: string;
  /** One per column of people asked for. */
  scores: Tally[];
  medians: (number | null)[];
}

export interface BreakdownType extends BreakdownRow {
  subtypes: BreakdownRow[];
}

/** Scores for each group of people (`columns`: their ids) in every type and subtype any of them answered. */
export function breakdown(cells: AnswerCell[], taxonomy: SubtypeRow[], columns: Set<string>[]): BreakdownType[] {
  const bySubtype = groupBy(cells, (c) => c.subtype_id);
  const row = (id: number, code: string, name: string, mine: AnswerCell[]): BreakdownRow => {
    const perColumn = columns.map((people) => mine.filter((c) => people.has(c.user_id)));
    return { id, code, name, scores: perColumn.map(tally), medians: perColumn.map((c) => medianSeconds(answersOf(c))) };
  };
  const answered = (r: BreakdownRow) => r.scores.some((s) => s.n > 0);
  return [...groupBy(taxonomy, (s) => s.category_id).values()]
    .map((subs) => {
      const all = subs.flatMap((s) => bySubtype.get(s.id) ?? []);
      return {
        ...row(subs[0].category_id, subs[0].category_code, subs[0].category_name, all),
        subtypes: subs.map((s) => row(s.id, s.code, s.name, bySubtype.get(s.id) ?? [])).filter(answered),
      };
    })
    .filter(answered);
}

export interface Gap {
  code: string;
  name: string;
  mine: Tally;
  others: Tally;
  /** Percentage points above (or below) everyone else on the subtype. */
  points: number;
}

/** How someone's score in each subtype compares with everyone else's, best first. Skips thin subtypes. */
export function gaps(cells: AnswerCell[], taxonomy: SubtypeRow[], userId: string, least = 5): Gap[] {
  return taxonomy
    .map((s) => {
      const here = cells.filter((c) => c.subtype_id === s.id);
      const mine = tally(here.filter((c) => c.user_id === userId));
      const others = tally(here.filter((c) => c.user_id !== userId));
      return { code: s.code, name: s.name, mine, others, points: 100 * (mine.right / mine.n - others.right / others.n) };
    })
    .filter((g) => g.mine.n >= least && g.others.n >= least)
    .sort((a, b) => b.points - a.points);
}

// Time and accuracy -----------------------------------------------------------------------------

/** Answers outside these times say nothing about thinking time: the page was left open, or no time was kept. */
export const MIN_SECONDS = 1;
export const MAX_SECONDS = 600;

const timed = (answers: Answer[]) =>
  answers.filter((a): a is { ok: boolean; s: number } => a.s !== null && a.s >= MIN_SECONDS && a.s <= MAX_SECONDS);

export interface Correlation {
  r: number;
  p: number;
}

/** Pearson's r with a two-sided p from Fisher's z. Null when either side doesn't vary, or there are under 4 points. */
export function correlation(x: number[], y: number[]): Correlation | null {
  const n = x.length;
  if (n < 4) return null;
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / n;
  const mx = mean(x);
  const my = mean(y);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  if (sxx < 1e-12 || syy < 1e-12) return null;
  const r = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
  const z = Math.abs(Math.atanh(Math.min(0.999999, Math.abs(r)))) * Math.sqrt(n - 3);
  return { r, p: 2 * (1 - normalCdf(z)) };
}

/** Abramowitz & Stegun 26.2.17; good to 7 decimals. */
function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * z);
  const tail = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return 1 - (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) * tail;
}

/** Logistic regression of right or wrong on log time, as a function from seconds to the chance of being right. */
export function logisticFit(answers: { ok: boolean; s: number }[]): ((seconds: number) => number) | null {
  const n = answers.length;
  const right = answers.filter((a) => a.ok).length;
  if (right === 0 || right === n) return null;
  const x = answers.map((a) => Math.log(a.s));
  const mean = x.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(x.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
  if (sd < 1e-9) return null;
  let a = Math.log(right / (n - right));
  let b = 0;
  for (let step = 0; step < 50; step++) {
    // Newton's method, with a little ridge on the slope so perfectly split answers still settle.
    let ga = 0, gb = -0.01 * b, haa = 0, hab = 0, hbb = 0.01;
    for (let i = 0; i < n; i++) {
      const z = (x[i] - mean) / sd;
      const p = 1 / (1 + Math.exp(-(a + b * z)));
      const w = Math.max(1e-9, p * (1 - p));
      const e = (answers[i].ok ? 1 : 0) - p;
      ga += e; gb += e * z; haa += w; hab += w * z; hbb += w * z * z;
    }
    const det = haa * hbb - hab * hab;
    const da = (hbb * ga - hab * gb) / det;
    const db = (haa * gb - hab * ga) / det;
    a += da; b += db;
    if (Math.abs(da) + Math.abs(db) < 1e-9) break;
  }
  return (seconds) => 1 / (1 + Math.exp(-(a + (b * (Math.log(seconds) - mean)) / sd)));
}

export interface TimeDot extends Tally {
  /** Median, shortest and longest time of the answers in this dot. */
  seconds: number;
  from: number;
  to: number;
}

export interface TimeFit {
  /** Answers used, and those left out for their time (see MIN_SECONDS). */
  n: number;
  left_out: number;
  dots: TimeDot[];
  /** The fitted chance of being right along the times most answers took. Empty when there are too few answers. */
  curve: { s: number; p: number }[];
  link: Correlation | null;
}

/** Too few answers to say anything about time. */
export const LEAST_FOR_DOTS = 20;
export const LEAST_FOR_CURVE = 30;

/**
 * Time spent against accuracy. One answer is only right or wrong, so answers are sorted by
 * time and split into equal groups, each a dot: its median time and its share right. The
 * curve is fitted to the single answers, not to the dots.
 */
export function timeFit(answers: Answer[], mostDots = 10): TimeFit {
  const used = timed(answers).sort((a, b) => a.s - b.s);
  const n = used.length;
  const fit: TimeFit = { n, left_out: answers.length - n, dots: [], curve: [], link: null };
  if (n < LEAST_FOR_DOTS) return fit;

  const groups = Math.min(mostDots, Math.max(3, Math.floor(n / 12)));
  for (let g = 0; g < groups; g++) {
    const part = used.slice(Math.round((g * n) / groups), Math.round(((g + 1) * n) / groups));
    fit.dots.push({
      seconds: quantile(part.map((a) => a.s), 0.5)!,
      from: part[0].s,
      to: part[part.length - 1].s,
      right: part.filter((a) => a.ok).length,
      n: part.length,
    });
  }
  if (n < LEAST_FOR_CURVE) return fit;

  fit.link = correlation(used.map((a) => Math.log(a.s)), used.map((a) => (a.ok ? 1 : 0)));
  const chance = logisticFit(used);
  if (chance) {
    const lo = Math.log(quantile(used.map((a) => a.s), 0.025)!);
    const hi = Math.log(quantile(used.map((a) => a.s), 0.975)!);
    for (let i = 0; i <= 24; i++) {
      const s = Math.exp(lo + ((hi - lo) * i) / 24);
      fit.curve.push({ s, p: chance(s) });
    }
  }
  return fit;
}

/** A straight fit of score on log time through one point a person, and how closely they follow it. */
export function peopleFit(people: { seconds: number; right: number; n: number }[]): { link: Correlation | null; line: { x: number; y: number }[] } {
  const x = people.map((p) => Math.log(p.seconds));
  const y = people.map((p) => p.right / p.n);
  const link = correlation(x, y);
  if (!link) return { link, line: [] };
  const n = x.length;
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  const slope = x.reduce((a, v, i) => a + (v - mx) * (y[i] - my), 0) / x.reduce((a, v) => a + (v - mx) ** 2, 0);
  return { link, line: [Math.min(...x), Math.max(...x)].map((v) => ({ x: Math.exp(v), y: my + slope * (v - mx) })) };
}

/** Whether a link is unlikely to be chance alone. */
export const isClear = (link: Correlation | null) => link !== null && link.p < 0.05;

/** The link between time and accuracy in words. */
export function linkWords(link: Correlation | null): string {
  if (!link) return "Too few answers to tell";
  if (!isClear(link)) return "No clear link";
  const size = Math.abs(link.r);
  const strength = size < 0.1 ? "Very weak link" : size < 0.3 ? "Weak link" : size < 0.5 ? "Moderate link" : "Strong link";
  return `${strength}: longer means ${link.r < 0 ? "less" : "more"} often right`;
}

export const pText = (p: number) => (p < 0.001 ? "p < 0.001" : `p = ${p.toFixed(p < 0.1 ? 3 : 2)}`);

export const secondsText = (s: number) => (s < 59.5 ? `${s < 9.95 ? Number(s.toFixed(1)) : Math.round(s)}s` : `${Number((s / 60).toFixed(1))} min`);
