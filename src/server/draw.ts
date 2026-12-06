/**
 * Choosing the two checkers for each question.
 *
 * Checkers come from the sprint's grounding team, which the admin picks. A
 * question's own setter never checks it. Within that rule the draw is random but
 * balanced: each question goes to the eligible team members with the fewest
 * checks so far, ties broken at random.
 */

export interface DrawQuestion {
  id: string;
  authorId: string;
  /** Checkers it already has and keeps (0–2). The draw fills the rest. */
  keep: string[];
}

export type DrawOutcome =
  | { ok: true; slots: { questionId: string; checkerIds: [string, string] }[] }
  | { ok: false; questionId: string; error: string };

/**
 * Runs the greedy draw several times and keeps the most even result (smallest
 * heaviest load, then smallest spread). `load` is work people already have that
 * the draw should balance against, such as checks on questions it isn't drawing.
 */
export function drawCheckers(
  questions: DrawQuestion[],
  teamIds: string[],
  { random = Math.random, attempts = 30, load = new Map<string, number>() }: { random?: () => number; attempts?: number; load?: Map<string, number> } = {},
): DrawOutcome {
  let best: { outcome: DrawOutcome; score: [number, number] } | null = null;
  for (let i = 0; i < attempts; i++) {
    const tally = new Map(teamIds.map((id) => [id, load.get(id) ?? 0]));
    const outcome = drawOnce(questions, teamIds, tally, random);
    if (!outcome.ok) return outcome;
    const values = [...tally.values()];
    const score: [number, number] = [Math.max(0, ...values), values.reduce((s, v) => s + v * v, 0)];
    if (!best || score[0] < best.score[0] || (score[0] === best.score[0] && score[1] < best.score[1])) {
      best = { outcome, score };
    }
  }
  return best?.outcome ?? { ok: true, slots: [] };
}

function drawOnce(questions: DrawQuestion[], teamIds: string[], load: Map<string, number>, random: () => number): DrawOutcome {
  for (const q of questions) for (const id of q.keep) load.set(id, (load.get(id) ?? 0) + 1);
  // Questions with the fewest eligible people go first, so they aren't left with only overloaded ones.
  const jitter = new Map(questions.map((q) => [q.id, random()]));
  const eligibleCount = (q: DrawQuestion) => teamIds.filter((id) => id !== q.authorId).length;
  const order = [...questions].sort((a, b) => eligibleCount(a) - eligibleCount(b) || jitter.get(a.id)! - jitter.get(b.id)!);

  const slots: { questionId: string; checkerIds: [string, string] }[] = [];
  for (const q of order) {
    const picked = q.keep.slice(0, 2);
    const eligible = teamIds.filter((id) => id !== q.authorId && !picked.includes(id));
    const need = 2 - picked.length;
    if (eligible.length < need) {
      return {
        ok: false,
        questionId: q.id,
        error: `Only ${eligible.length + picked.length} team member${eligible.length + picked.length === 1 ? "" : "s"} besides its setter can check it; it needs two. Add more people to the team.`,
      };
    }
    const tie = new Map(eligible.map((id) => [id, random()]));
    const chosen = eligible.sort((a, b) => load.get(a)! - load.get(b)! || tie.get(a)! - tie.get(b)!).slice(0, need);
    for (const id of chosen) load.set(id, load.get(id)! + 1);
    slots.push({ questionId: q.id, checkerIds: [...picked, ...chosen] as [string, string] });
  }
  return { ok: true, slots };
}
