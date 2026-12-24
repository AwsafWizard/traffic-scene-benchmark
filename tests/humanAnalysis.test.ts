import { describe, expect, it } from "vitest";
import {
  breakdown, correlation, gaps, likelyRange, linkWords, logisticFit, peopleFit, quantile, secondsText, tally, timeFit,
  type Answer, type AnswerCell, type SubtypeRow,
} from "@/server/humanAnalysis";

const taxonomy: SubtypeRow[] = [
  { id: 1, code: "1.1", name: "Vehicles", category_id: 10, category_code: "1", category_name: "Objects" },
  { id: 2, code: "1.2", name: "People", category_id: 10, category_code: "1", category_name: "Objects" },
  { id: 3, code: "2.1", name: "Signs", category_id: 20, category_code: "2", category_name: "Rules" },
];
const cell = (user_id: string, subtype_id: number, ok: number[], s: (number | null)[] = ok.map(() => 10)): AnswerCell => ({ user_id, subtype_id, ok, s });

describe("scores by type", () => {
  const cells = [cell("a", 1, [1, 1, 0, 1]), cell("a", 2, [0], [40]), cell("b", 1, [0, 1])];

  it("adds subtypes up to their type, per column of people", () => {
    const [objects, ...rest] = breakdown(cells, taxonomy, [new Set(["a"]), new Set(["b"]), new Set(["a", "b"])]);
    expect(rest).toEqual([]); // nobody answered type 2
    expect(objects.scores).toEqual([{ right: 3, n: 5 }, { right: 1, n: 2 }, { right: 4, n: 7 }]);
    expect(objects.subtypes.map((s) => s.code)).toEqual(["1.1", "1.2"]);
    expect(objects.subtypes[1].scores[1]).toEqual({ right: 0, n: 0 });
    expect(objects.subtypes[1].medians).toEqual([40, null, 40]);
    expect(tally(cells)).toEqual({ right: 4, n: 7 });
  });

  it("compares someone with everyone else, skipping thin subtypes", () => {
    const many = [cell("a", 1, [1, 1, 1, 1, 0]), cell("b", 1, [1, 0, 0, 0, 0]), cell("a", 2, [1, 1]), cell("b", 2, [0, 0, 0, 0, 0, 0])];
    const found = gaps(many, taxonomy, "a");
    expect(found.map((g) => g.code)).toEqual(["1.1"]);
    expect(found[0].points).toBeCloseTo(60);
  });
});

describe("statistics", () => {
  it("quantiles and score ranges", () => {
    expect(quantile([], 0.5)).toBeNull();
    expect(quantile([4, 1, 3, 2], 0.5)).toBe(2.5);
    const [lo, hi] = likelyRange({ right: 50, n: 100 })!;
    expect(lo).toBeCloseTo(0.4038, 3);
    expect(hi).toBeCloseTo(0.5962, 3);
    expect(likelyRange({ right: 0, n: 0 })).toBeNull();
  });

  it("correlation with its p-value", () => {
    const c = correlation([1, 2, 3, 4, 5, 6], [2, 1, 4, 3, 6, 5])!;
    expect(c.r).toBeCloseTo(0.8286, 3);
    // Fisher: atanh(0.8286) * sqrt(3) = 2.05
    expect(c.p).toBeCloseTo(0.0402, 2);
    expect(correlation([1, 1, 1, 1], [1, 2, 3, 4])).toBeNull();
    expect(correlation([1, 2], [1, 2])).toBeNull();
  });

  it("finds the logistic curve the answers came from", () => {
    // 100 answers at each time, right exactly as often as 1 / (1 + e^-(3 - ln s)) says.
    const answers = [2, 5, 10, 20, 50, 100].flatMap((s) => {
      const right = Math.round(100 / (1 + Math.exp(-(3 - Math.log(s)))));
      return Array.from({ length: 100 }, (_, i) => ({ s, ok: i < right }));
    });
    const chance = logisticFit(answers)!;
    for (const s of [2, 10, 100]) expect(chance(s)).toBeCloseTo(1 / (1 + Math.exp(-(3 - Math.log(s)))), 1);
    expect(logisticFit(answers.map((a) => ({ ...a, ok: true })))).toBeNull();
  });

  it("settles when time splits right from wrong perfectly", () => {
    const chance = logisticFit(Array.from({ length: 40 }, (_, i) => ({ s: i + 1, ok: i < 20 })))!;
    expect(chance(2)).toBeGreaterThan(0.9);
    expect(chance(39)).toBeLessThan(0.1);
  });
});

describe("time against accuracy", () => {
  const answers = (n: number): Answer[] => Array.from({ length: n }, (_, i) => ({ s: 2 + i, ok: i % 10 >= Math.floor((i * 10) / n) }));

  it("splits the answers into equal dots that cover them all", () => {
    const fit = timeFit([...answers(120), { s: 4000, ok: true }, { s: 0, ok: true }, { s: null, ok: false }]);
    expect(fit.n).toBe(120);
    expect(fit.left_out).toBe(3);
    expect(fit.dots).toHaveLength(10);
    expect(fit.dots.reduce((a, d) => a + d.n, 0)).toBe(120);
    expect(fit.dots[0].right / fit.dots[0].n).toBeGreaterThan(fit.dots[9].right / fit.dots[9].n);
    expect(fit.link!.r).toBeLessThan(0);
    expect(fit.curve[0].p).toBeGreaterThan(fit.curve[fit.curve.length - 1].p);
    expect(linkWords(fit.link)).toMatch(/longer means less often right/);
  });

  it("draws nothing from a handful of answers, and no curve from a few", () => {
    expect(timeFit(answers(19)).dots).toEqual([]);
    expect(timeFit(answers(25)).dots).toHaveLength(3);
    expect(timeFit(answers(25)).curve).toEqual([]);
    expect(linkWords(timeFit(answers(25)).link)).toBe("Too few answers to tell");
  });

  it("fits a line through people", () => {
    const people = [10, 20, 40, 80].map((seconds, i) => ({ seconds, right: 50 + 10 * i, n: 100 }));
    const { line, link } = peopleFit(people);
    expect(link!.r).toBeCloseTo(1);
    expect(line[0]).toEqual({ x: expect.closeTo(10), y: expect.closeTo(0.5) });
    expect(line[1]).toEqual({ x: expect.closeTo(80), y: expect.closeTo(0.8) });
    expect(peopleFit([]).line).toEqual([]);
  });

  it("writes times", () => {
    expect([2.44, 10, 59.6, 90, 300].map(secondsText)).toEqual(["2.4s", "10s", "1 min", "1.5 min", "5 min"]);
  });
});
