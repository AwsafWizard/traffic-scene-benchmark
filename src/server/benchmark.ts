import "server-only";
import fs from "node:fs";
import path from "node:path";

/**
 * The frozen benchmark run and every breakdown the admin Benchmark page shows. People are
 * ids here; the page looks their names up live. Nothing here touches the database.
 *
 * The run is read from data/benchmark-results.json (written by scripts/bench/site-data.py,
 * the build traces it into each release). It holds every question's answer key,
 * so it's kept out of git; without it the snapshot is empty and the page says so.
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
  ci: [number, number];
  cost: number;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  ranAt: [string, string];
}

export interface BenchQuestion {
  id: string;
  code: string;
  prompt: string;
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

interface Snapshot {
  name: string;
  frozenAt: string;
  models: BenchModel[];
  questions: BenchQuestion[];
  answers: Record<string, [string | null, string][]>;
}

export const bench: Snapshot = fs.existsSync(FILE)
  ? JSON.parse(fs.readFileSync(FILE, "utf8"))
  : { name: "", frozenAt: "", models: [], questions: [], answers: {} };
const Q = bench.questions;
const M = bench.models;

/** right[m][i]: did model m answer question i correctly. */
const right = M.map((m) => bench.answers[m.slug].map(([chosen], i) => chosen === Q[i].correct));
/** Share of a question's blind checker answers that were correct, or null when it has none. */
const humanScore = Q.map((q) => {
  const blind = q.checks.filter((c) => c[2] !== null);
  return blind.length ? blind.filter((c) => c[2] === q.correct).length / blind.length : null;
});
const chanceOf = (i: number) => 1 / Q[i].options.length;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const accOn = (m: number, ids: number[]) => mean(ids.map((i) => Number(right[m][i])));
const humanOn = (ids: number[]) => mean(ids.map((i) => humanScore[i]).filter((h): h is number => h !== null));
export const adjust = (acc: number, chance: number) => (acc - chance) / (1 - chance);

const ALL = Q.map((_, i) => i);
const HUMAN = ALL.filter((i) => humanScore[i] !== null);

export const facts = {
  questions: Q.length,
  images: new Set(Q.map((q) => q.image)).size,
  chance: mean(ALL.map(chanceOf)),
  humanQuestions: HUMAN.length,
  human: humanOn(ALL),
  humanAdjusted: adjust(humanOn(ALL), mean(HUMAN.map(chanceOf))),
  cost: M.reduce((a, m) => a + m.cost, 0),
  marked: Q.filter((q) => q.marks.length > 0).length,
};

export interface LeaderRow {
  model: BenchModel;
  accuracy: number;
  adjusted: number;
  onHuman: number;
  noAnswer: number;
}

/** One row per model, best first. */
export function leaderboard(): LeaderRow[] {
  return M.map((model, m) => ({
    model,
    accuracy: accOn(m, ALL),
    adjusted: adjust(accOn(m, ALL), facts.chance),
    onHuman: accOn(m, HUMAN),
    noAnswer: bench.answers[model.slug].filter(([chosen]) => chosen === null).length,
  })).sort((a, b) => b.accuracy - a.accuracy);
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

/**
 * Accuracy of every model, the checkers and chance on each group of questions. A key
 * function may return several keys (a question with two tags counts in both).
 */
export function breakdown(keyOf: (q: BenchQuestion) => string | string[]): GroupRow[] {
  const groups = new Map<string, number[]>();
  Q.forEach((q, i) => {
    const keys = keyOf(q);
    for (const k of Array.isArray(keys) ? keys : [keys]) groups.set(k, [...(groups.get(k) ?? []), i]);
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
export const tagGroups = [...new Set(Q.flatMap((q) => Object.keys(q.tags)))].sort();

const words = (q: BenchQuestion) => q.prompt.trim().split(/\s+/).length;
const yesNo = (q: BenchQuestion) => {
  const texts = q.options.map(([, t]) => t.trim().toLowerCase().replace(/[.!]$/, ""));
  if (texts.length !== 2 || !texts.includes("yes") || !texts.includes("no")) return "Not a yes/no question";
  const answer = q.options.find(([id]) => id === q.correct)![1].trim().toLowerCase();
  return answer.startsWith("yes") ? "Yes/no, answer is yes" : "Yes/no, answer is no";
};

/** The question-side ways to slice the results; people and sprints are added by the page, which knows their names. */
export const DIMENSIONS: { id: string; title: string; keyOf: (q: BenchQuestion) => string | string[]; sort?: "n" }[] = [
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
export function positionBias() {
  const letters = "ABCDE".split("");
  return M.map((model) => {
    const hits = letters.map(() => ({ n: 0, right: 0 }));
    let pickedA = 0, twoOption = 0, correctA = 0;
    bench.answers[model.slug].forEach(([chosen, order], i) => {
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
export function agreement(): number[][] {
  const A = M.map((m) => bench.answers[m.slug]);
  return M.map((_, a) => M.map((_, b) => mean(Q.map((_, i) => Number(A[a][i][0] !== null && A[a][i][0] === A[b][i][0])))));
}

/** How many questions each number of models got right, with the checkers' accuracy on them. */
export function difficulty() {
  const counts = Q.map((_, i) => right.filter((r) => r[i]).length);
  return M.map((_, k) => k).concat(M.length).map((k) => {
    const ids = ALL.filter((i) => counts[i] === k);
    return { k, n: ids.length, humanN: ids.filter((i) => humanScore[i] !== null).length, human: humanOn(ids), chance: mean(ids.map(chanceOf)) };
  });
}

/** The models as one voter: plurality vote (a tie counts as wrong), any model right, and every model right. */
export function ensemble() {
  let vote = 0, any = 0, all = 0;
  Q.forEach((q, i) => {
    const tally = new Map<string, number>();
    for (const m of M) {
      const c = bench.answers[m.slug][i][0];
      if (c !== null) tally.set(c, (tally.get(c) ?? 0) + 1);
    }
    const top = Math.max(0, ...tally.values());
    const leaders = [...tally].filter(([, n]) => n === top);
    if (leaders.length === 1 && leaders[0][0] === q.correct) vote++;
    if (right.some((r) => r[i])) any++;
    if (right.every((r) => r[i])) all++;
  });
  return { vote: vote / Q.length, any: any / Q.length, all: all / Q.length };
}

/**
 * Checkers' majority against the models' plurality on the questions with blind answers:
 * where people and models agree and where they part.
 */
export function humanVsModels() {
  const cell = { both: 0, humanOnly: 0, modelsOnly: 0, neither: 0 };
  for (const i of HUMAN) {
    const h = humanScore[i]! > 0.5;
    const m = right.filter((r) => r[i]).length > M.length / 2;
    if (h && m) cell.both++;
    else if (h) cell.humanOnly++;
    else if (m) cell.modelsOnly++;
    else cell.neither++;
  }
  return { ...cell, n: HUMAN.length };
}

export interface CheckerRow {
  id: string;
  n: number;
  accuracy: number;
  /** Mean and best model accuracy on the same questions. */
  modelsMean: number;
  modelsBest: number;
}

/** Each checker's blind accuracy, next to the models on exactly the questions that checker answered. */
export function checkers(): CheckerRow[] {
  const by = new Map<string, { i: number; ok: boolean }[]>();
  Q.forEach((q, i) => {
    for (const [checker, , blind] of q.checks) if (blind !== null) by.set(checker, [...(by.get(checker) ?? []), { i, ok: blind === q.correct }]);
  });
  return [...by].map(([id, rows]) => {
    const ids = rows.map((r) => r.i);
    const models = M.map((_, m) => accOn(m, ids));
    return { id, n: rows.length, accuracy: mean(rows.map((r) => Number(r.ok))), modelsMean: mean(models), modelsBest: Math.max(...models) };
  });
}

export interface HardQuestion {
  q: BenchQuestion;
  right: number;
  human: number | null;
  /** The option most models picked instead, and how many picked it. */
  topWrong: { text: string; n: number } | null;
  noAnswer: number;
}

/** Questions at most `max` models got right, hardest first. */
export function hardest(max: number): HardQuestion[] {
  return ALL.map((i) => {
    const q = Q[i];
    const wrong = new Map<string, number>();
    let noAnswer = 0;
    for (const m of M) {
      const c = bench.answers[m.slug][i][0];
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
