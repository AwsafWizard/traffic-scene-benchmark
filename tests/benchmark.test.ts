import { describe, expect, it } from "vitest";
import { bench, view } from "../src/server/benchmark";

const first = view({ set: "benchmark-all", status: "all", drop: "", target: 0 });
const { agreement, breakdown, checkers, difficulty, ensemble, facts, humanVsModels, leaderboard, positionBias } = first;

// The admin Benchmark page must show the numbers scripts/bench/analyze.py wrote to results.md for the same run.
// The snapshot isn't in git (it holds the answer key), so this runs only where it's present.
describe.skipIf(bench.questions.length === 0)("benchmark snapshot", () => {
  it("matches results.md", () => {
    expect(facts.questions).toBe(1379);
    expect(facts.images).toBe(1227);
    expect(facts.chance).toBeCloseTo(0.436, 3);
    expect(facts.humanQuestions).toBe(840);
    expect(facts.human).toBeCloseTo(0.801, 3);
    const top = leaderboard().slice(0, 2).map((r) => [r.model.slug, Number(r.accuracy.toFixed(3)), Number(r.adjusted.toFixed(3))]);
    expect(top).toEqual([["gemini-4-hydrogen", 0.815, 0.672], ["claude-opus-5.5", 0.811, 0.664]]);
    expect(leaderboard().find((r) => r.model.slug === "mistral-large-4")!.noAnswer).toBe(28);
  });

  it("keeps every count consistent", () => {
    const groups = breakdown((q) => q.v);
    expect(groups.reduce((a, g) => a + g.n, 0)).toBe(facts.questions);
    // Verifiable questions are never checked blind.
    expect(groups.find((g) => g.key === "V")!.humanN).toBe(0);
    expect(difficulty().reduce((a, d) => a + d.n, 0)).toBe(facts.questions);
    const h = humanVsModels();
    expect(h.both + h.humanOnly + h.modelsOnly + h.neither).toBe(facts.humanQuestions);
    for (const r of positionBias()) expect(r.byLetter.reduce((a, l) => a + l.n, 0)).toBe(facts.questions);
    const firstSet = bench.questions.filter((q) => q.set === "benchmark-all");
    expect(checkers().reduce((a, c) => a + c.n, 0)).toBe(firstSet.flatMap((q) => q.checks.filter((c) => c[2] !== null)).length);
    const e = ensemble();
    expect(e.all).toBeLessThanOrEqual(e.vote);
    expect(e.vote).toBeLessThanOrEqual(e.any);
    const a = agreement();
    expect(a[0][1]).toBe(a[1][0]);
  });

  it("leaves out questions as the filters say", () => {
    const all = view({ set: "", status: "all", drop: "", target: 0 });
    expect(all.facts.questions).toBe(bench.questions.length);
    const allRight = view({ set: "", status: "all", drop: "allRight", target: 0 });
    expect(allRight.base - allRight.removed).toBe(allRight.facts.questions);
    expect(allRight.difficulty().at(-1)!.n).toBe(0);
    const capped = view({ set: "", status: "all", drop: "every", target: 0.65 + 1e-9 });
    expect(Math.max(...capped.leaderboard().map((r) => r.accuracy))).toBeLessThanOrEqual(0.65 + 1e-9);
    const meanCapped = view({ set: "", status: "all", drop: "mean", target: 0.65 });
    const rows = meanCapped.leaderboard();
    // Summed in another order than view() sums them, so it can land a rounding error above.
    expect(rows.reduce((a, r) => a + r.accuracy, 0) / rows.length).toBeLessThan(0.65 + 1e-9);
    // The fewest removals: one question fewer and the mean would still be at or above the target.
    expect(meanCapped.removed).toBeLessThan(capped.removed);
    const accepted = view({ set: "", status: "accepted", drop: "", target: 0 });
    const other = view({ set: "", status: "other", drop: "", target: 0 });
    expect(accepted.facts.questions + other.facts.questions).toBe(all.facts.questions);
  });

  it("keeps only a question list's members", () => {
    const members = new Set(bench.questions.slice(0, 50).map((q) => q.id));
    expect(view({ set: "", list: "test-first-50", status: "all", drop: "", target: 0 }, members).facts.questions).toBe(50);
  });

  it("leaves a model out of the questions it was not run on", () => {
    const notRun = bench.models.map((m) => bench.answers[m.slug].filter((a) => a === null).length);
    const k = notRun.findIndex((n) => n > 0);
    if (k < 0) return;
    const slug = bench.models[k].slug;
    const ranOn = bench.questions.map((_, i) => i).filter((i) => bench.answers[slug][i] !== null);
    const expected = ranOn.filter((i) => bench.answers[slug][i]![0] === bench.questions[i].correct).length / ranOn.length;
    const row = view({ set: "", status: "all", drop: "", target: 0 }).leaderboard().find((r) => r.model.slug === slug)!;
    expect(row.notRun).toBe(notRun[k]);
    expect(row.accuracy).toBeCloseTo(expected, 10);
    // The leave-out filters never divide by the questions it was not run on.
    for (const r of view({ set: "", status: "all", drop: "every", target: 0.6 }).leaderboard()) expect(r.accuracy).toBeLessThan(0.6);
  });
});
