/**
 * How the standings score a sprint. Pure functions, so the rules can be tested
 * and tuned in one place.
 *
 * Everyone is judged against their own target, as a percentage, because targets
 * differ from person to person:
 *
 *  - Writing: the share of their target written by the writing deadline. Questions
 *    written after it don't count, and someone short of their target at the deadline
 *    loses points for every full 10 minutes until they reach it (or writing ends).
 *    Each question the admin rejected (dropped) or sent back costs points too. A
 *    rejected question doesn't count towards the target, but it was handed in, so
 *    it doesn't keep the late clock running.
 *  - Checking: the share of their checks finished by the checking deadline, with the
 *    same late rule until they're all done (or the sprint closes).
 *  - Failing the models: bonus points on top of the writing score from their fool
 *    rate, the average share of models that got each of their accepted MCQs wrong.
 *    It's a rate, not a total, so questions the models don't answer (descriptions)
 *    neither help nor hurt. With only a few MCQs the bonus is scaled down. Sprints
 *    the models haven't been run on yet earn none.
 *
 * A sprint's score weighs the two parts they had; the overall score is the average
 * of their sprint scores, so it doesn't matter how many sprints someone took part in.
 *
 * Expert sprints are scored on one thing only, the models their accepted questions
 * fool (see scoreExpert), and stay out of the overall score: their points aren't a
 * percentage, so they don't average with the other sprints.
 */

export const RULES = {
  /** Weight of writing and of checking when someone did both. */
  writingWeight: 0.7,
  checkingWeight: 0.3,
  /** Points off for each question the admin rejected (dropped), net of any restored. */
  rejected: 1,
  /** Points off each time the admin sent one of their questions back. */
  sentBack: 0.5,
  /** Points off for each question the admin had to fix themselves instead of sending it back. */
  fixedByAdmin: 0.5,
  /** Bonus for fooling every model on every accepted MCQ; in proportion to the fool rate otherwise. */
  maxModelBonus: 20,
  /** MCQs the models answered needed for the full bonus; fewer scale it down in proportion. */
  modelBonusFullAt: 10,
  /** Points off for each full `lateBlockMinutes` past a deadline while still short. */
  latePerBlock: 1,
  lateBlockMinutes: 10,
  /** At most this many points off for lateness, per part. */
  lateCap: 20,
} as const;

export interface PartInput {
  /** What they had to do: their writing target, or the checks given to them. */
  target: number;
  /** When each piece that counts was finished, null if it still isn't. Order doesn't matter. */
  doneAt: (Date | null)[];
  /**
   * When each piece was handed in, including questions the admin later rejected:
   * this drives the late clock, so a rejection costs its own penalty and not lateness
   * as well. Defaults to doneAt.
   */
  handedInAt?: (Date | null)[];
  /** The stage's deadline; without one everything counts as on time. */
  deadline: Date | null;
  /** When the stage ended, or now while it's still running: the late clock stops here. */
  end: Date;
}

export interface PartScore {
  target: number;
  /** Finished by the deadline (no more than the target counts). */
  onTime: number;
  /** Finished after the deadline: done, but not counted. */
  late: number;
  /** Minutes past the deadline until they reached their target, or until the stage ended. */
  lateMinutes: number;
  /** When they had handed in their target, if they did. */
  reachedAt: Date | null;
  percent: number;
  latePenalty: number;
}

const sorted = (times: (Date | null)[]) => times.filter((d): d is Date => d !== null).sort((a, b) => a.getTime() - b.getTime());

export function scorePart({ target, doneAt, handedInAt, deadline, end }: PartInput): PartScore {
  const done = sorted(doneAt);
  const onTimeAll = deadline ? done.filter((d) => d <= deadline).length : done.length;
  const onTime = Math.min(onTimeAll, target);
  const handedIn = handedInAt ? sorted(handedInAt) : done;
  const reachedAt = target > 0 && handedIn.length >= target ? handedIn[target - 1] : null;
  const handedInOnTime = deadline ? handedIn.filter((d) => d <= deadline).length : handedIn.length;
  let lateMinutes = 0;
  if (deadline && target > 0 && handedInOnTime < target) {
    const stop = reachedAt && reachedAt < end ? reachedAt : end;
    lateMinutes = Math.max(0, (stop.getTime() - deadline.getTime()) / 60000);
  }
  return {
    target,
    onTime,
    late: done.length - onTimeAll,
    lateMinutes: Math.floor(lateMinutes),
    reachedAt,
    percent: target > 0 ? (onTime / target) * 100 : 0,
    latePenalty: latePenalty(lateMinutes),
  };
}

/** Points off for being this many minutes late: per full block, up to the cap. */
export const latePenalty = (minutes: number) =>
  Math.min(RULES.lateCap, Math.floor(minutes / RULES.lateBlockMinutes) * RULES.latePerBlock);

/**
 * What the admin set by hand for a person in a sprint, where the app's record is
 * missing or wrong; each null is still worked out from the data.
 */
export interface Correction {
  target: number | null;
  writtenOnTime: number | null;
  lateMinutes: number | null;
  rejected: number | null;
  /** Checks finished by the checking deadline, and how late they were. */
  checkedOnTime?: number | null;
  checkingLateMinutes?: number | null;
  note: string | null;
}

export interface SprintInput {
  writing: PartInput | null;
  checking: PartInput | null;
  /** Times the admin rejected (dropped) one of their questions, and restored one. */
  drops: number;
  restores: number;
  /** Times the admin sent one of their questions back. */
  sentBack: number;
  /** Their questions the admin fixed in place. */
  fixed?: number;
  /** How their accepted questions did against the models (see ModelResults). */
  models?: ModelResults | null;
  correction?: Correction | null;
}

export interface ModelResults {
  /** Accepted questions the models answered. */
  questions: number;
  /** Model answers to those, and how many of them were wrong. */
  answered: number;
  wrong: number;
  /** Over those questions, the sum of the share of models that got each one wrong. */
  fooledShare: number;
}

/** Average share of models that got each MCQ wrong, 0–1 (0 when none were answered). */
export function foolRate(m: ModelResults | null | undefined): number {
  return m?.questions ? m.fooledShare / m.questions : 0;
}

/** The fooled-models bonus: the fool rate times the maximum, scaled down below `modelBonusFullAt` MCQs. */
export function modelBonus(m: ModelResults | null | undefined): number {
  if (!m?.questions) return 0;
  return round1(RULES.maxModelBonus * foolRate(m) * Math.min(1, m.questions / RULES.modelBonusFullAt));
}

export interface SprintScore {
  writing: (PartScore & {
    rejected: number; rejectedPenalty: number; sentBack: number; sentBackPenalty: number;
    fixed: number; fixedPenalty: number;
    /** How their questions did against the models, and the bonus that earned. */
    models: ModelResults;
    /** Average share of models that got each of their MCQs wrong, 0–1. */
    foolRate: number;
    modelBonus: number;
    score: number;
    /** Which of the numbers came from the admin's correction rather than the record. */
    corrected: { target: boolean; onTime: boolean; lateMinutes: boolean; rejected: boolean };
    note: string | null;
  }) | null;
  checking: (PartScore & {
    score: number;
    /** Which of the numbers came from the admin's correction rather than the record. */
    corrected: { onTime: boolean; lateMinutes: boolean };
    note: string | null;
  }) | null;
  /** In an expert sprint, the models their questions fooled (writing and checking are then null). */
  expert?: ExpertScore | null;
  /** One decimal: 0–100 before the models bonus, which can take it past 100; an expert sprint's points. */
  score: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function scoreSprint(input: SprintInput): SprintScore {
  const fix = input.correction;
  const writingIn = input.writing && fix?.target != null ? { ...input.writing, target: fix.target } : input.writing;
  let w = writingIn && writingIn.target > 0 ? scorePart(writingIn) : null;
  if (w && fix?.writtenOnTime != null) {
    const onTime = Math.min(fix.writtenOnTime, w.target);
    w = { ...w, onTime, percent: (onTime / w.target) * 100, late: Math.max(0, w.onTime + w.late - fix.writtenOnTime) };
  }
  if (w && fix?.lateMinutes != null) w = { ...w, lateMinutes: fix.lateMinutes, latePenalty: latePenalty(fix.lateMinutes) };
  let c = input.checking && input.checking.target > 0 ? scorePart(input.checking) : null;
  if (c && fix?.checkedOnTime != null) {
    const onTime = Math.min(fix.checkedOnTime, c.target);
    c = { ...c, onTime, percent: (onTime / c.target) * 100, late: Math.max(0, c.onTime + c.late - fix.checkedOnTime) };
  }
  if (c && fix?.checkingLateMinutes != null) c = { ...c, lateMinutes: fix.checkingLateMinutes, latePenalty: latePenalty(fix.checkingLateMinutes) };
  const rejected = fix?.rejected ?? Math.max(0, input.drops - input.restores);
  const writing = w && {
    ...w,
    rejected,
    rejectedPenalty: rejected * RULES.rejected,
    sentBack: input.sentBack,
    sentBackPenalty: input.sentBack * RULES.sentBack,
    fixed: input.fixed ?? 0,
    fixedPenalty: (input.fixed ?? 0) * RULES.fixedByAdmin,
    models: input.models ?? { questions: 0, answered: 0, wrong: 0, fooledShare: 0 },
    foolRate: foolRate(input.models),
    modelBonus: modelBonus(input.models),
    score: 0,
    corrected: { target: fix?.target != null, onTime: fix?.writtenOnTime != null, lateMinutes: fix?.lateMinutes != null, rejected: fix?.rejected != null },
    note: fix?.note ?? null,
  };
  if (writing) {
    const penalties = writing.latePenalty + writing.rejectedPenalty + writing.sentBackPenalty + writing.fixedPenalty;
    writing.score = round1(Math.max(0, writing.percent - penalties) + writing.modelBonus);
  }
  const checking = c && {
    ...c,
    score: round1(Math.max(0, c.percent - c.latePenalty)),
    corrected: { onTime: fix?.checkedOnTime != null, lateMinutes: fix?.checkingLateMinutes != null },
    note: fix?.note ?? null,
  };
  const parts = [
    writing && { score: writing.score, weight: RULES.writingWeight },
    checking && { score: checking.score, weight: RULES.checkingWeight },
  ].filter((p) => p !== null);
  const weight = parts.reduce((n, p) => n + p.weight, 0);
  const score = weight > 0 ? round1(parts.reduce((n, p) => n + p.score * p.weight, 0) / weight) : 0;
  return { writing, checking, score };
}

/** The overall score: the plain average of the sprint scores someone has. */
export function overallScore(sprintScores: number[]): number {
  return sprintScores.length ? round1(sprintScores.reduce((a, b) => a + b, 0) / sprintScores.length) : 0;
}

// Expert sprints ------------------------------------------------------------------------------

/**
 * An expert sprint pays only for fooling the models, and pays more where they had
 * rarely been fooled: fooling a model on a question earns `pointsPerModel` times that
 * model's accuracy on the question's type before the sprint (frozen when writing
 * started). Fooling a model that had been right 95% of the time on a type earns 9.5;
 * one that had been right 40% of the time there, 4. Only accepted multiple-choice
 * questions count, so a question with a wrong answer key earns nothing.
 *
 * A type a model has answered only a few times leans on its accuracy everywhere, as if
 * that were `priorAnswers` more answers, so one lucky answer doesn't set the price. A
 * model with no record at all takes every model's accuracy; with no record anywhere,
 * every fool earns the full points.
 */
export const EXPERT = {
  pointsPerModel: 10,
  priorAnswers: 5,
} as const;

/** How one model did on one type before the sprint. */
export interface BaselineCell {
  model_id: number;
  category_id: number;
  answered: number;
  correct: number;
}

/** A model's accuracy on a type before the sprint, 0–1, smoothed as EXPERT describes. */
export function expertAccuracy(baseline: BaselineCell[]): (modelId: number, categoryId: number) => number {
  const cell = new Map(baseline.map((b) => [`${b.model_id}:${b.category_id}`, b]));
  const totals = new Map<number, { answered: number; correct: number }>();
  let answered = 0, correct = 0;
  for (const b of baseline) {
    const t = totals.get(b.model_id) ?? { answered: 0, correct: 0 };
    t.answered += b.answered;
    t.correct += b.correct;
    totals.set(b.model_id, t);
    answered += b.answered;
    correct += b.correct;
  }
  const everyone = answered ? correct / answered : 1;
  return (modelId, categoryId) => {
    const t = totals.get(modelId);
    const prior = t?.answered ? t.correct / t.answered : everyone;
    const c = cell.get(`${modelId}:${categoryId}`);
    return c ? (c.correct + EXPERT.priorAnswers * prior) / (c.answered + EXPERT.priorAnswers) : prior;
  };
}

/** One model's answer to one of an expert's accepted questions. */
export interface ExpertAnswer {
  question_id: string;
  code: string;
  category_id: number;
  category: string;
  model_id: number;
  model: string;
  wrong: boolean;
}

export interface ExpertQuestion {
  id: string;
  code: string;
  category: string;
  answered: number;
  /** The models it fooled, with what each was worth. */
  fooled: { model: string; points: number }[];
  points: number;
}

export interface ExpertScore {
  /** Accepted questions the models answered. */
  questions: number;
  /** Model answers to them, and how many were wrong. */
  answers: number;
  fooled: number;
  points: number;
  byQuestion: ExpertQuestion[];
}

export function scoreExpert(answers: ExpertAnswer[], accuracy: (modelId: number, categoryId: number) => number): ExpertScore {
  const byId = new Map<string, ExpertQuestion>();
  for (const a of answers) {
    const q = byId.get(a.question_id) ?? { id: a.question_id, code: a.code, category: a.category, answered: 0, fooled: [], points: 0 };
    q.answered++;
    if (a.wrong) {
      const points = EXPERT.pointsPerModel * accuracy(a.model_id, a.category_id);
      q.fooled.push({ model: a.model, points: round1(points) });
      q.points += points;
    }
    byId.set(a.question_id, q);
  }
  const byQuestion = [...byId.values()]
    .map((q) => ({ ...q, points: round1(q.points), fooled: q.fooled.sort((x, y) => y.points - x.points) }))
    .sort((a, b) => b.points - a.points || a.code.localeCompare(b.code));
  return {
    questions: byQuestion.length,
    answers: answers.length,
    fooled: answers.filter((a) => a.wrong).length,
    // Summed unrounded, so the total doesn't drift from rounding each question.
    points: round1([...byId.values()].reduce((n, q) => n + q.points, 0)),
    byQuestion,
  };
}
