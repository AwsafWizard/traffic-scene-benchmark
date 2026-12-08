import { describe, expect, it } from "vitest";
import { overallScore, RULES, scorePart, scoreSprint } from "../src/app/standings/score";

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

describe("overallScore", () => {
  it("averages sprints, so the number of sprints taken part in doesn't matter", () => {
    expect(overallScore([80])).toBe(80);
    expect(overallScore([80, 80, 80])).toBe(80);
    expect(overallScore([])).toBe(0);
  });
});
