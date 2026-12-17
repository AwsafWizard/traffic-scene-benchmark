import { describe, expect, it } from "vitest";
import { expertAccuracy, overallScore, RULES, scoreExpert, scorePart, scoreSprint } from "../src/app/standings/score";

const deadline = new Date("2026-11-20T18:00:00Z");
const at = (minutes: number) => new Date(deadline.getTime() + minutes * 60000);
/** n pieces finished before the deadline, then the rest at the given minutes after it. */
const times = (onTime: number, lateAt: number[] = []) => [...Array.from({ length: onTime }, (_, i) => at(-600 + i)), ...lateAt.map(at)];

describe("scorePart", () => {
  it("counts only what was finished by the deadline, as a share of the target", () => {
    const s = scorePart({ target: 75, doneAt: times(58), deadline, end: at(0) });
    expect(s.onTime).toBe(58);
    expect(s.percent).toBeCloseTo(77.33, 1);
  });

  it("runs the late clock until the target is reached", () => {
    // 65 of 75 in time, the last 10 two hours late.
    const s = scorePart({ target: 75, doneAt: times(65, Array.from({ length: 10 }, (_, i) => 12 * (i + 1))), deadline, end: at(600) });
    expect(s.onTime).toBe(65);
    expect(s.late).toBe(10);
    expect(s.lateMinutes).toBe(120);
    expect(s.latePenalty).toBe(12 * RULES.latePerBlock);
  });

  it("runs it until the stage ends for someone who never reaches the target, up to the cap", () => {
    const s = scorePart({ target: 55, doneAt: times(47), deadline, end: at(35) });
    expect(s.lateMinutes).toBe(35);
    expect(s.latePenalty).toBe(3);
    expect(scorePart({ target: 55, doneAt: times(47), deadline, end: at(60 * 24) }).latePenalty).toBe(RULES.lateCap);
  });

  it("doesn't run the late clock for questions handed in on time and rejected later", () => {
    const s = scorePart({ target: 80, doneAt: times(64), handedInAt: times(80), deadline, end: at(900) });
    expect(s.percent).toBe(80);
    expect(s.latePenalty).toBe(0);
  });

  it("doesn't go past 100% or charge anyone who met the target in time", () => {
    const s = scorePart({ target: 10, doneAt: times(12), deadline, end: at(500) });
    expect(s.percent).toBe(100);
    expect(s.latePenalty).toBe(0);
  });

  it("treats unfinished pieces as not done, and no deadline as no lateness", () => {
    const s = scorePart({ target: 4, doneAt: [at(-5), null, at(30), null], deadline: null, end: at(100) });
    expect(s.onTime).toBe(2);
    expect(s.latePenalty).toBe(0);
  });
});

describe("scoreSprint", () => {
  it("takes rejections and send-backs off the writing score", () => {
    // 64 of 80 accepted, the other 16 rejected by the admin.
    const s = scoreSprint({
      writing: { target: 80, doneAt: times(64), handedInAt: times(80), deadline, end: at(600) },
      checking: null,
      drops: 18,
      restores: 2,
      sentBack: 3,
    });
    expect(s.writing?.rejected).toBe(16);
    expect(s.writing?.score).toBe(80 - 16 * RULES.rejected - 3 * RULES.sentBack);
    expect(s.score).toBe(s.writing?.score);
  });

  it("weighs writing and checking, or uses whichever part someone had", () => {
    const writing = { target: 10, doneAt: times(10), deadline, end: at(0) };
    const checking = { target: 10, doneAt: times(5), deadline, end: at(0) };
    expect(scoreSprint({ writing, checking, drops: 0, restores: 0, sentBack: 0 }).score).toBe(
      100 * RULES.writingWeight + 50 * RULES.checkingWeight,
    );
    expect(scoreSprint({ writing: null, checking, drops: 0, restores: 0, sentBack: 0 }).score).toBe(50);
  });

  it("never goes below zero", () => {
    const s = scoreSprint({ writing: { target: 80, doneAt: times(16), deadline, end: at(5000) }, checking: null, drops: 10, restores: 0, sentBack: 0 });
    expect(s.score).toBe(0);
  });
});

describe("admin fixes", () => {
  it("cost the setter for each question the admin fixed in place", () => {
    const s = scoreSprint({
      writing: { target: 10, doneAt: times(10), deadline, end: at(0) },
      checking: null, drops: 0, restores: 0, sentBack: 1, fixed: 3,
    });
    expect(s.writing?.fixedPenalty).toBe(3 * RULES.fixedByAdmin);
    expect(s.writing?.score).toBe(100 - RULES.sentBack - 3 * RULES.fixedByAdmin);
  });
});

describe("failing the models", () => {
  const writing = { target: 10, doneAt: times(10), deadline, end: at(0) };
  const models = (questions: number, fooledShare: number) => ({ questions, answered: questions * 10, wrong: Math.round(fooledShare * 10), fooledShare });

  it("pays the max times the average share of models fooled per MCQ", () => {
    // 20 MCQs that fooled, on average, a quarter of the models.
    const s = scoreSprint({ writing, checking: null, drops: 0, restores: 0, sentBack: 0, models: models(20, 5) });
    expect(s.writing?.foolRate).toBe(0.25);
    expect(s.writing?.modelBonus).toBe(RULES.maxModelBonus / 4);
    expect(s.writing?.score).toBe(100 + RULES.maxModelBonus / 4);
  });

  it("pays the full max only when every model got every MCQ wrong", () => {
    const s = scoreSprint({ writing, checking: null, drops: 0, restores: 0, sentBack: 0, models: models(40, 40) });
    expect(s.writing?.modelBonus).toBe(RULES.maxModelBonus);
  });

  it("is a rate, so a setter with fewer MCQs (more descriptions) earns the same at the same rate", () => {
    const many = scoreSprint({ writing, checking: null, drops: 0, restores: 0, sentBack: 0, models: models(80, 24) });
    const few = scoreSprint({ writing, checking: null, drops: 0, restores: 0, sentBack: 0, models: models(40, 12) });
    expect(few.writing?.modelBonus).toBe(many.writing?.modelBonus);
  });

  it("is scaled down below the MCQ count needed for the full bonus", () => {
    const one = scoreSprint({ writing, checking: null, drops: 0, restores: 0, sentBack: 0, models: models(1, 0.5) });
    expect(one.writing?.modelBonus).toBe(RULES.maxModelBonus * 0.5 * (1 / RULES.modelBonusFullAt));
    const half = scoreSprint({ writing, checking: null, drops: 0, restores: 0, sentBack: 0, models: models(RULES.modelBonusFullAt / 2, RULES.modelBonusFullAt / 2) });
    expect(half.writing?.modelBonus).toBe(RULES.maxModelBonus / 2);
  });

  it("is added after the penalties, so it still counts when they take writing to zero", () => {
    const s = scoreSprint({ writing: { ...writing, doneAt: times(1) }, checking: null, drops: 20, restores: 0, sentBack: 0, models: models(10, 10) });
    expect(s.writing?.score).toBe(RULES.maxModelBonus);
  });

  it("earns nothing in a sprint the models haven't answered, or with only descriptions", () => {
    const s = scoreSprint({ writing, checking: null, drops: 0, restores: 0, sentBack: 0 });
    expect(s.writing?.modelBonus).toBe(0);
    expect(s.writing?.models.questions).toBe(0);
    expect(s.score).toBe(100);
    const descriptionsOnly = scoreSprint({ writing, checking: null, drops: 0, restores: 0, sentBack: 0, models: models(0, 0) });
    expect(descriptionsOnly.writing?.modelBonus).toBe(0);
  });

  it("is weighed with the rest of writing", () => {
    const s = scoreSprint({ writing, checking: { target: 4, doneAt: times(4), deadline, end: at(0) }, drops: 0, restores: 0, sentBack: 0, models: models(10, 10) });
    expect(s.score).toBe(Math.round(((100 + RULES.maxModelBonus) * RULES.writingWeight + 100 * RULES.checkingWeight) * 10) / 10);
  });
});

describe("corrections", () => {
  const fix = (c: Partial<{ target: number; writtenOnTime: number; lateMinutes: number; rejected: number }>) => ({
    target: null, writtenOnTime: null, lateMinutes: null, rejected: null, note: null, ...c,
  });

  it("score Sabbir's sprint from what really happened when the record doesn't show it", () => {
    // No deadline was set, so the data alone says all 75 were on time.
    const s = scoreSprint({
      writing: { target: 75, doneAt: times(75), deadline: null, end: at(0) },
      checking: null, drops: 0, restores: 0, sentBack: 0,
      correction: fix({ writtenOnTime: 65, lateMinutes: 120 }),
    });
    expect(s.writing?.onTime).toBe(65);
    expect(s.writing?.latePenalty).toBe(12);
    expect(s.writing?.score).toBeCloseTo(86.7 - 12, 1);
    expect(s.writing?.corrected).toEqual({ target: false, onTime: true, lateMinutes: true, rejected: false });
  });

  it("take the rejected count as given, and keep what isn't corrected", () => {
    const s = scoreSprint({
      writing: { target: 80, doneAt: times(80), deadline, end: at(0) },
      checking: null, drops: 3, restores: 0, sentBack: 1,
      correction: fix({ writtenOnTime: 64, lateMinutes: 0, rejected: 16 }),
    });
    expect(s.writing?.score).toBe(80 - 16 * RULES.rejected - RULES.sentBack);
  });

  it("score against a corrected target", () => {
    const s = scoreSprint({
      writing: { target: 50, doneAt: [], deadline, end: at(0) }, checking: null, drops: 0, restores: 0, sentBack: 0,
      correction: fix({ target: 55, writtenOnTime: 47, lateMinutes: 0 }),
    });
    expect(s.writing?.target).toBe(55);
    expect(s.writing?.percent).toBeCloseTo(85.45, 1);
  });

  it("never count more than the target", () => {
    const s = scoreSprint({
      writing: { target: 10, doneAt: [], deadline, end: at(0) }, checking: null, drops: 0, restores: 0, sentBack: 0,
      correction: fix({ writtenOnTime: 12 }),
    });
    expect(s.writing?.percent).toBe(100);
  });

  it("count every check as done in time when the admin says so", () => {
    // 20 checks, only 12 finished by the deadline and the rest an hour late.
    const s = scoreSprint({
      writing: null,
      checking: { target: 20, doneAt: [...times(12), ...Array.from({ length: 8 }, () => new Date(deadline.getTime() + 3_600_000))], deadline, end: at(0) },
      drops: 0, restores: 0, sentBack: 0,
      correction: { ...fix({}), checkedOnTime: 20, checkingLateMinutes: 0 },
    });
    expect(s.checking?.onTime).toBe(20);
    expect(s.checking?.late).toBe(0);
    expect(s.checking?.latePenalty).toBe(0);
    expect(s.checking?.score).toBe(100);
    expect(s.checking?.corrected).toEqual({ onTime: true, lateMinutes: true });
  });

  it("leave checking alone when only writing is corrected", () => {
    const s = scoreSprint({
      writing: { target: 10, doneAt: times(10), deadline, end: at(0) },
      checking: { target: 10, doneAt: times(5), deadline, end: at(0) },
      drops: 0, restores: 0, sentBack: 0,
      correction: fix({ writtenOnTime: 10 }),
    });
    expect(s.checking?.onTime).toBe(5);
    expect(s.checking?.corrected).toEqual({ onTime: false, lateMinutes: false });
  });
});

describe("overallScore", () => {
  it("averages sprints, so the number of sprints taken part in doesn't matter", () => {
    expect(overallScore([80])).toBe(80);
    expect(overallScore([80, 80, 80])).toBe(80);
    expect(overallScore([])).toBe(0);
  });
});

describe("expert sprints", () => {
  const cells = [
    // Model 1: strong on type 1, weak on type 2.
    { model_id: 1, category_id: 1, answered: 95, correct: 95 },
    { model_id: 1, category_id: 2, answered: 5, correct: 1 },
  ];

  it("prices a fooled model at its smoothed accuracy on the type", () => {
    const acc = expertAccuracy(cells);
    // Overall 96/100; type 1: (95 + 5 × 0.96) / 100; type 2: (1 + 5 × 0.96) / 10.
    expect(acc(1, 1)).toBeCloseTo(0.998);
    expect(acc(1, 2)).toBeCloseTo(0.58);
    // A type it never answered takes its overall accuracy.
    expect(acc(1, 3)).toBeCloseTo(0.96);
    // A model with no record takes everyone's; with no record at all, the full value.
    expect(acc(2, 1)).toBeCloseTo(0.96);
    expect(expertAccuracy([])(1, 1)).toBe(1);
  });

  it("pays only for models fooled, more where they were rarely fooled", () => {
    const acc = expertAccuracy(cells);
    const a = (question_id: string, category_id: number, model_id: number, wrong: boolean) =>
      ({ question_id, code: question_id, category_id, category: String(category_id), model_id, model: `M${model_id}`, wrong });
    const s = scoreExpert([a("q1", 1, 1, true), a("q1", 1, 2, false), a("q2", 2, 1, true), a("q3", 2, 1, false)], acc);
    expect(s.questions).toBe(3);
    expect(s.answers).toBe(4);
    expect(s.fooled).toBe(2);
    expect(s.points).toBeCloseTo(10 * 0.998 + 10 * 0.58, 1);
    expect(s.byQuestion.map((q) => q.code)).toEqual(["q1", "q2", "q3"]);
    expect(s.byQuestion[2].points).toBe(0);
    expect(scoreExpert([], acc).points).toBe(0);
  });
});
