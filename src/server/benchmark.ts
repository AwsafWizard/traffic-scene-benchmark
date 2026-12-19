import "server-only";
import fs from "node:fs";
import path from "node:path";

/**
 * The frozen benchmark runs and every breakdown the admin Benchmark page shows. People are
 * ids here; the page looks their names up live. Nothing here touches the database.
 *
 * The runs are read from data/benchmark-results.json (written by scripts/bench/site-data.py,
 * the build traces it into each release). It holds every question's answer key,
 * so it's kept out of git; without it the snapshot is empty and the page says so.
 *
 * view() picks the questions to analyse (which set, which status, which questions to leave
 * out) and returns every breakdown computed on just those.
 */
const FILE = path.join(process.cwd(), "data", "benchmark-results.json");

export interface BenchModel {
  slug: string;
  name: string;
  short: string;
  tier: string;
  openrouter: string;
  settings: string;
  note: string | null;
  providers: string[];
  ranAt: [string, string];
}

export interface BenchQuestion {
  id: string;
  code: string;
  prompt: string;
  /** The run folder the question was frozen in. */
  set: string;
  /** Its status when it was frozen. */
  status: string;
  options: [string, string][];
  correct: string;
  cat: string;
  catName: string;
  sub: string;
  subName: string;
  v: string;
  marks: string[];
  tags: Record<string, string[]>;
  image: string;
  author: string;
  sprint: number;
  sprintName: string;
  written: string;
  checks: [string, string | null, string | null][];
}

/** [chosen option id or null, option ids in the order shown, cost in USD, tokens in, tokens out, ms] */
type Answer = [string | null, string, number, number, number, number];

interface Snapshot {
  name: string;
  sets: string[];
  frozenAt: string;
  models: BenchModel[];
  questions: BenchQuestion[];
  /** null where the model was not run on that question (skipped.json in the run's folder). */
  answers: Record<string, (Answer | null)[]>;
}

export const bench: Snapshot = fs.existsSync(FILE)
  ? JSON.parse(fs.readFileSync(FILE, "utf8"))
  : { name: "", sets: [], frozenAt: "", models: [], questions: [], answers: {} };
const M = bench.models;

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN;
};
export const adjust = (acc: number, chance: number) => (acc - chance) / (1 - chance);
/** right[m][i] over the whole snapshot: did model m answer question i correctly. */
const RIGHT = M.map((m) => bench.answers[m.slug].map((a, i) => a !== null && a[0] === bench.questions[i].correct));
/** ran[m][i]: was model m run on question i. A question a model was not run on is left out of its accuracy. */
const RAN = M.map((m) => bench.answers[m.slug].map((a) => a !== null));
const share = (m: number, ids: number[]) => {
  const on = ids.filter((i) => RAN[m][i]);
  return on.reduce((a, i) => a + Number(RIGHT[m][i]), 0) / on.length;
};
const isProprietary = (m: BenchModel) => m.tier.startsWith("proprietary");
/** The two best models on every question in the snapshot: the frontier the "frontier" filters mean. */
export const FRONTIER = M.map((_, m) => m)
  .sort((a, b) => share(b, bench.questions.map((_, i) => i)) - share(a, bench.questions.map((_, i) => i)))
  .slice(0, 2);

export const STATUSES = {
  accepted: "Accepted questions",
  all: "Every status",
  other: "Not accepted (flagged, dropped, unchecked)",
} as const;

/** Ways to leave out the questions the models find easy, to see what the rest would score. */
export const DROPS = {
  "": "Leave nothing out",
  allRight: "Leave out questions every model got right",
  proprietaryRight: "Leave out questions every proprietary model got right",
  frontierRight: "Leave out questions both frontier models got right",
  frontierEither: "Leave out questions either frontier model got right",
  mean: "Leave out the fewest questions to bring the models' mean to the target or lower",
  every: "Leave out the fewest questions to bring every model to the target or lower",
} as const;

export interface ViewParams {
  set: string;
  /** A question list (question_lists in the database); the page passes its members to view(). */
  list?: string;
  status: keyof typeof STATUSES;
  drop: keyof typeof DROPS;
  /** Accuracy target for the "mean" and "every" drops, 0–1. */
  target: number;
}

const cache = new Map<string, ReturnType<typeof analyse>>();

/** Every breakdown on the questions the params pick; the snapshot never changes, so views are cached. */
export function view(params: ViewParams, members?: ReadonlySet<string>) {
  // shortcut: a list's members are cached under its name until the app restarts; key on the members if lists get edited in place.
  const key = JSON.stringify(params);
  if (!cache.has(key)) cache.set(key, analyse(params, members));
  return cache.get(key)!;
}

function analyse({ set, list, status, drop, target }: ViewParams, members?: ReadonlySet<string>) {
  const base = bench.questions
    .map((_, i) => i)
    .filter((i) => {
      const q = bench.questions[i];
      return (!set || q.set === set) && (!list || members?.has(q.id) === true) && (status === "all" || (status === "accepted") === (q.status === "accepted"));
    });
  const nRight = (i: number) => RIGHT.filter((r) => r[i]).length;
  const nRan = (i: number) => RAN.filter((r) => r[i]).length;
  const accsOf = (ids: number[]) => M.map((_, m) => share(m, ids));
  let kept = base;
  if (drop === "allRight") kept = base.filter((i) => nRight(i) < nRan(i));
  if (drop === "proprietaryRight") kept = base.filter((i) => !M.every((m, k) => !isProprietary(m) || !RAN[k][i] || RIGHT[k][i]));
  if (drop === "frontierRight") kept = base.filter((i) => !FRONTIER.every((k) => RIGHT[k][i]));
  if (drop === "frontierEither") kept = base.filter((i) => !FRONTIER.some((k) => RIGHT[k][i]));
  if (drop === "mean" || drop === "every") {
    // Leave out the questions most models got right first (both frontier models right breaks ties).
    // For the mean this is the fewest possible; for "every model" it is a greedy answer, not a proven minimum.
    const order = [...base].sort((a, b) => nRight(b) / nRan(b) - nRight(a) / nRan(a) || Number(FRONTIER.every((k) => RIGHT[k][b])) - Number(FRONTIER.every((k) => RIGHT[k][a])));
    const met = (accs: number[]) => (drop === "mean" ? mean(accs) : Math.max(...accs)) < target;
    // Running totals make each step O(models).
    const hits = RIGHT.map((r) => base.reduce((a, i) => a + Number(r[i]), 0));
    const ran = RAN.map((r) => base.reduce((a, i) => a + Number(r[i]), 0));
    let k = 0;
    while (k < order.length && !met(hits.map((h, m) => h / ran[m]))) {
      RIGHT.forEach((r, m) => (hits[m] -= Number(r[order[k]])));
      RAN.forEach((r, m) => (ran[m] -= Number(r[order[k]])));
      k++;
    }
    const gone = new Set(order.slice(0, k));
    kept = base.filter((i) => !gone.has(i));
  }
  return { ...engine(kept), base: base.length, removed: base.length - kept.length, baseAccs: accsOf(base) };
}

/** Every breakdown, on the questions at these snapshot indices. */
function engine(ids: number[]) {
const Q = ids.map((i) => bench.questions[i]);
const A = Object.fromEntries(M.map((m) => [m.slug, ids.map((i) => bench.answers[m.slug][i])]));
/** right[m][i]: did model m answer question i correctly. ran[m][i]: was it run on it at all. */
const right = M.map((m) => A[m.slug].map((a, i) => a !== null && a[0] === Q[i].correct));
const ran = M.map((m) => A[m.slug].map((a) => a !== null));
/** Share of a question's blind checker answers that were correct, or null when it has none. */
const humanScore = Q.map((q) => {
  const blind = q.checks.filter((c) => c[2] !== null);
  return blind.length ? blind.filter((c) => c[2] === q.correct).length / blind.length : null;
});
const chanceOf = (i: number) => 1 / Q[i].options.length;
const accOn = (m: number, ids: number[]) => mean(ids.filter((i) => ran[m][i]).map((i) => Number(right[m][i])));
const humanOn = (ids: number[]) => mean(ids.map((i) => humanScore[i]).filter((h): h is number => h !== null));

const ALL = Q.map((_, i) => i);
const HUMAN = ALL.filter((i) => humanScore[i] !== null);

const facts = {
  questions: Q.length,
  images: new Set(Q.map((q) => q.image)).size,
  chance: mean(ALL.map(chanceOf)),
  humanQuestions: HUMAN.length,
  human: humanOn(ALL),
  humanAdjusted: adjust(humanOn(ALL), mean(HUMAN.map(chanceOf))),
  cost: M.reduce((a, m) => a + A[m.slug].reduce((s, x) => s + (x?.[2] ?? 0), 0), 0),
  marked: Q.filter((q) => q.marks.length > 0).length,
};

/**
 * 95% interval for each model's accuracy: bootstrap over images (questions on one image move
 * together), 1,000 resamples from a fixed seed so the page shows the same numbers every time.
 */
function intervals(): [number, number][] {
  const images = [...new Set(Q.map((q) => q.image))];
  const at = new Map(images.map((img, k) => [img, k]));
  const n = M.map(() => images.map(() => 0));
  const hit = M.map(() => images.map(() => 0));
  Q.forEach((q, i) => {
    const k = at.get(q.image)!;
    right.forEach((r, m) => {
      if (!ran[m][i]) return;
      n[m][k]++;
      hit[m][k] += Number(r[i]);
    });
  });
  let seed = 0;
  const rand = () => {
    // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const samples = M.map(() => [] as number[]);
  const sums = new Float64Array(M.length);
  const totals = new Float64Array(M.length);
  for (let b = 0; b < 1000; b++) {
    sums.fill(0);
    totals.fill(0);
    for (let j = 0; j < images.length; j++) {
      const k = Math.floor(rand() * images.length);
      for (let m = 0; m < M.length; m++) {
        sums[m] += hit[m][k];
        totals[m] += n[m][k];
      }
    }
    M.forEach((_, m) => samples[m].push(sums[m] / totals[m]));
  }
  return samples.map((s) => (s.sort((a, b) => a - b), [s[25], s[974]]));
}
/** One row per model, best first. */
function leaderboard(): LeaderRow[] {
  const ci = Q.length ? intervals() : M.map((): [number, number] => [NaN, NaN]);
  return M.map((model, m) => {
    const a = A[model.slug].filter((x): x is Answer => x !== null);
    return {
      model,
      notRun: Q.length - a.length,
      accuracy: accOn(m, ALL),
      adjusted: adjust(accOn(m, ALL), facts.chance),
      onHuman: accOn(m, HUMAN),
      noAnswer: a.filter(([chosen]) => chosen === null).length,
      ci: ci[m],
      cost: a.reduce((s, x) => s + x[2], 0),
      tokensIn: Math.round(mean(a.map((x) => x[3]))),
      tokensOut: Math.round(mean(a.map((x) => x[4]))),
      latencyMs: median(a.map((x) => x[5])),
    };
  }).sort((a, b) => b.accuracy - a.accuracy);
}

/**
 * Accuracy of every model, the checkers and chance on each group of questions. A key
 * function may return several keys (a question with two tags counts in both).
 */
function breakdown(keyOf: (q: BenchQuestion) => string | string[]): GroupRow[] {
  const groups = new Map<string, number[]>();
  Q.forEach((q, i) => {
    const keys = keyOf(q);
    for (const k of Array.isArray(keys) ? keys : [keys]) {
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(i);
    }
  });
  return [...groups].map(([key, ids]) => {
    const models = M.map((_, m) => accOn(m, ids));
    return {
      key,
      n: ids.length,
      chance: mean(ids.map(chanceOf)),
      humanN: ids.filter((i) => humanScore[i] !== null).length,
      human: humanOn(ids),
      models,
      mean: mean(models),
    };
  });
}

/** Every tag group on the images, in a fixed order. */
const tagGroups = [...new Set(Q.flatMap((q) => Object.keys(q.tags)))].sort();

const words = (q: BenchQuestion) => q.prompt.trim().split(/\s+/).length;
const yesNo = (q: BenchQuestion) => {
  const texts = q.options.map(([, t]) => t.trim().toLowerCase().replace(/[.!]$/, ""));
  if (texts.length !== 2 || !texts.includes("yes") || !texts.includes("no")) return "Not a yes/no question";
  const answer = q.options.find(([id]) => id === q.correct)![1].trim().toLowerCase();
  return answer.startsWith("yes") ? "Yes/no, answer is yes" : "Yes/no, answer is no";
};

/** The question-side ways to slice the results; people and sprints are added by the page, which knows their names. */
const DIMENSIONS: { id: string; title: string; keyOf: (q: BenchQuestion) => string | string[]; sort?: "n" }[] = [
  { id: "category", title: "Category", keyOf: (q) => `${q.cat}. ${q.catName}` },
  { id: "subtype", title: "Subtype", keyOf: (q) => `${q.sub} ${q.subName}` },
  { id: "verifiability", title: "Verifiability", keyOf: (q) => ({ V: "V · Verifiable", C: "C · Consensus", I: "I · Inferential" })[q.v] ?? q.v },
  { id: "options", title: "Number of options", keyOf: (q) => `${q.options.length} options` },
  { id: "yesno", title: "Yes/no questions", keyOf: yesNo },
  {
    id: "marks",
    title: "Marks drawn on the image",
    keyOf: (q) => (q.marks.length === 0 ? "No marks" : q.marks.map((k) => ({ box: "Boxes", pen: "Pen strokes" })[k] ?? k).join(" + ")),
  },
  {
    id: "length",
    title: "Question length",
    keyOf: (q) => {
      const w = words(q);
      return w <= 6 ? "1. Up to 6 words" : w <= 10 ? "2. 7–10 words" : w <= 15 ? "3. 11–15 words" : "4. 16 words or more";
    },
  },
  ...tagGroups.map((g) => ({
    id: `tag-${g}`,
    title: g,
    keyOf: (q: BenchQuestion) => (q.tags[g]?.length ? q.tags[g] : ["Untagged"]),
    sort: "n" as const,
  })),
];

/**
 * Accuracy by where the correct option appeared (A, B, C…) in the order the model saw.
 * Options were shuffled per question and per model, so a gap between letters is a
 * letter preference, not something about the questions.
 */
function positionBias() {
  const letters = "ABCDE".split("");
  return M.map((model) => {
    const hits = letters.map(() => ({ n: 0, right: 0 }));
    let pickedA = 0, twoOption = 0, correctA = 0;
    A[model.slug].forEach((x, i) => {
      if (!x) return;
      const [chosen, order] = x;
      const at = order.indexOf(Q[i].correct);
      hits[at].n++;
      if (chosen === Q[i].correct) hits[at].right++;
      if (order.length === 2) {
        twoOption++;
        if (chosen === order[0]) pickedA++;
        if (at === 0) correctA++;
      }
    });
    return { model, byLetter: hits, pickedA: pickedA / twoOption, correctA: correctA / twoOption };
  });
}

/** Share of questions on which two models chose the same option (no answer never matches). */
function agreement(): number[][] {
  const AA = M.map((m) => A[m.slug]);
  const both = (a: number, b: number) => ALL.filter((i) => ran[a][i] && ran[b][i]);
  return M.map((_, a) => M.map((_, b) => mean(both(a, b).map((i) => Number(AA[a][i]![0] !== null && AA[a][i]![0] === AA[b][i]![0])))));
}

/** How many questions each number of models got right, with the checkers' accuracy on them. */
function difficulty() {
  // shortcut: a question a model was not run on can reach at most M.length - 1 here; fine while that is a handful of questions.
  const counts = Q.map((_, i) => right.filter((r) => r[i]).length);
  return M.map((_, k) => k).concat(M.length).map((k) => {
    const ids = ALL.filter((i) => counts[i] === k);
    return { k, n: ids.length, humanN: ids.filter((i) => humanScore[i] !== null).length, human: humanOn(ids), chance: mean(ids.map(chanceOf)) };
  });
}

/** The models as one voter: plurality vote (a tie counts as wrong), any model right, and every model right. */
function ensemble() {
  let vote = 0, any = 0, all = 0;
  Q.forEach((q, i) => {
    const tally = new Map<string, number>();
    for (const m of M) {
      const c = A[m.slug][i]?.[0] ?? null;
      if (c !== null) tally.set(c, (tally.get(c) ?? 0) + 1);
    }
    const top = Math.max(0, ...tally.values());
    const leaders = [...tally].filter(([, n]) => n === top);
    if (leaders.length === 1 && leaders[0][0] === q.correct) vote++;
    if (right.some((r) => r[i])) any++;
    if (right.every((r, m) => r[i] || !ran[m][i])) all++;
  });
  return { vote: vote / Q.length, any: any / Q.length, all: all / Q.length };
}

/**
 * Checkers' majority against the models' plurality on the questions with blind answers:
 * where people and models agree and where they part.
 */
function humanVsModels() {
  const cell = { both: 0, humanOnly: 0, modelsOnly: 0, neither: 0 };
  for (const i of HUMAN) {
    const h = humanScore[i]! > 0.5;
    const m = right.filter((r) => r[i]).length > ran.filter((r) => r[i]).length / 2;
    if (h && m) cell.both++;
    else if (h) cell.humanOnly++;
    else if (m) cell.modelsOnly++;
    else cell.neither++;
  }
  return { ...cell, n: HUMAN.length };
}

/** Each checker's blind accuracy, next to the models on exactly the questions that checker answered. */
function checkers(): CheckerRow[] {
  const by = new Map<string, { i: number; ok: boolean }[]>();
  Q.forEach((q, i) => {
    for (const [checker, , blind] of q.checks) {
      if (blind === null) continue;
      if (!by.has(checker)) by.set(checker, []);
      by.get(checker)!.push({ i, ok: blind === q.correct });
    }
  });
  return [...by].map(([id, rows]) => {
    const ids = rows.map((r) => r.i);
    const models = M.map((_, m) => accOn(m, ids));
    return { id, n: rows.length, accuracy: mean(rows.map((r) => Number(r.ok))), modelsMean: mean(models), modelsBest: Math.max(...models) };
  });
}

/** Questions at most `max` models got right, hardest first. */
function hardest(max: number): HardQuestion[] {
  return ALL.map((i) => {
    const q = Q[i];
    const wrong = new Map<string, number>();
    let noAnswer = 0;
    for (const m of M) {
      const x = A[m.slug][i];
      if (!x) continue;
      const c = x[0];
      if (c === null) noAnswer++;
      else if (c !== q.correct) wrong.set(c, (wrong.get(c) ?? 0) + 1);
    }
    const [id, n] = [...wrong].sort((a, b) => b[1] - a[1])[0] ?? [];
    return {
      q,
      right: right.filter((r) => r[i]).length,
      human: humanScore[i],
      topWrong: id ? { text: q.options.find(([o]) => o === id)?.[1] ?? id, n: n! } : null,
      noAnswer,
    };
  })
    .filter((h) => h.right <= max)
    .sort((a, b) => a.right - b.right || a.q.code.localeCompare(b.q.code));
}

return { facts, leaderboard, breakdown, DIMENSIONS, positionBias, agreement, difficulty, ensemble, humanVsModels, checkers, hardest };
}

export interface LeaderRow {
  model: BenchModel;
  /** Questions in the view this model was not run on (left out of its accuracy). */
  notRun: number;
  accuracy: number;
  adjusted: number;
  onHuman: number;
  noAnswer: number;
  ci: [number, number];
  cost: number;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
}

export interface GroupRow {
  key: string;
  n: number;
  chance: number;
  humanN: number;
  human: number;
  /** Accuracy per model, in roster order. */
  models: number[];
  mean: number;
}

export interface CheckerRow {
  id: string;
  n: number;
  accuracy: number;
  /** Mean and best model accuracy on the same questions. */
  modelsMean: number;
  modelsBest: number;
}

export interface HardQuestion {
  q: BenchQuestion;
  right: number;
  human: number | null;
  /** The option most models picked instead, and how many picked it. */
  topWrong: { text: string; n: number } | null;
  noAnswer: number;
}

