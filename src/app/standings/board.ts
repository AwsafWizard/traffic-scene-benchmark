import { createHash } from "node:crypto";
import type { StandingsFacts, StandingsSprint } from "@/server/pages";
import { standInNames } from "./names";
import { expertAccuracy, overallScore, scoreExpert, scoreSprint, type SprintScore } from "./score";

/** What a person did in one sprint, beyond the score: for the details. */
export interface SprintQuality {
  accepted: number;
  flagged: number;
  blind: number;
  matches: number;
  avgSeconds: number | null;
}

export interface SprintEntry {
  sprint: StandingsSprint;
  result: SprintScore;
  quality: SprintQuality;
  /** When each of their questions (not rejected) was written, oldest first. */
  writtenAt: Date[];
}

export interface Player {
  id: string;
  realName: string;
  /** The stand-in name on this board. */
  name: string;
  /** Opaque id for this board's detail link; changes from board to board. */
  key: string;
  score: number;
  rank: number;
  /** The sprints behind the score: one on a sprint board, every closed one overall. */
  entries: SprintEntry[];
}

export type BoardId = "overall" | number;

export interface Board {
  id: BoardId;
  title: string;
  sprint: StandingsSprint | null;
  players: Player[];
}

/** One sprint's entry per person who had something to do in it. */
function sprintEntries(facts: StandingsFacts, sprint: StandingsSprint): Map<string, SprintEntry> {
  const mine = <T extends { sprint_id: number; user_id: string }>(rows: T[]) =>
    new Map(rows.filter((r) => r.sprint_id === sprint.id).map((r) => [r.user_id, r]));
  const targets = mine(facts.targets);
  const written = mine(facts.written);
  const checks = mine(facts.checks);
  const admin = mine(facts.admin);
  const corrections = mine(facts.corrections);
  const models = mine(facts.models);
  const expert = sprint.kind === "expert";
  const accuracy = expert ? expertAccuracy(facts.baselines.filter((b) => b.sprint_id === sprint.id)) : null;
  const entries = new Map<string, SprintEntry>();
  for (const user of facts.users) {
    const fix = corrections.get(user.id);
    const target = fix?.target ?? targets.get(user.id)?.target ?? 0;
    const w = written.get(user.id);
    const c = checks.get(user.id);
    // In an expert sprint only the experts (who have a topic) score; checking isn't scored.
    if (!user.active || (target === 0 && (expert || !c?.assigned))) continue;
    const a = admin.get(user.id);
    const m = models.get(user.id);
    const result: SprintScore = accuracy ? expertResult(facts, sprint.id, user.id, accuracy) : scoreSprint({
      writing: target > 0 ? { target, doneAt: w?.written_at ?? [], handedInAt: w?.handed_in_at ?? [], deadline: sprint.writing_deadline, end: sprint.writing_end } : null,
      checking: c?.assigned ? { target: c.assigned, doneAt: c.done_at, deadline: sprint.checking_deadline, end: sprint.checking_end } : null,
      drops: a?.drops ?? 0,
      restores: a?.restores ?? 0,
      sentBack: a?.sent_back ?? 0,
      fixed: a?.fixed ?? 0,
      models: m && { questions: m.questions, answered: m.answered, wrong: m.wrong, fooledShare: m.fooled_share },
      correction: fix && {
        target: fix.target, writtenOnTime: fix.written_on_time, lateMinutes: fix.late_minutes, rejected: fix.rejected,
        checkedOnTime: fix.checked_on_time, checkingLateMinutes: fix.checking_late_minutes, note: fix.note,
      },
    });
    entries.set(user.id, {
      sprint,
      result,
      writtenAt: w?.written_at ?? [],
      quality: {
        accepted: w?.accepted ?? 0,
        flagged: w?.flagged ?? 0,
        blind: c?.blind ?? 0,
        matches: c?.matches ?? 0,
        avgSeconds: c?.avg_seconds ?? null,
      },
    });
  }
  return entries;
}

/** An expert's sprint result: only the models their accepted questions fooled. */
function expertResult(facts: StandingsFacts, sprintId: number, userId: string, accuracy: ReturnType<typeof expertAccuracy>): SprintScore {
  const answers = facts.expert.filter((a) => a.sprint_id === sprintId && a.user_id === userId);
  const expert = scoreExpert(answers, accuracy);
  return { writing: null, checking: null, expert, score: expert.points };
}

/**
 * Whether someone's sprint goes on the boards: only if they both wrote and checked in it.
 * While the sprint is still being written no one has checked yet, so writers are enough.
 * In an expert sprint, every expert is on it.
 */
function onBoard(entry: SprintEntry): boolean {
  if (entry.result.expert) return true;
  if (!entry.result.writing) return false;
  const stillWriting = entry.sprint.checking_start === null && entry.sprint.status !== "closed";
  return stillWriting || entry.result.checking !== null;
}

const playerKey = (round: string, id: string) => createHash("sha256").update(`player:${round}:${id}`).digest("hex").slice(0, 12);

function rank(round: string, rows: { id: string; realName: string; score: number; entries: SprintEntry[] }[], ranked: Set<string>): Player[] {
  // Names are drawn over everyone who'd be on the board, so taking someone off it
  // doesn't change anyone else's name.
  const names = standInNames(rows.map((r) => r.id), round);
  const sorted = rows
    .filter((r) => ranked.has(r.id))
    .map((r) => ({ ...r, name: names.get(r.id)!, key: playerKey(round, r.id), rank: 0 }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  // Equal scores share a rank.
  sorted.forEach((p, i) => (p.rank = i > 0 && p.score === sorted[i - 1].score ? sorted[i - 1].rank : i + 1));
  return sorted;
}

/**
 * The board for one sprint, or overall: the average over every closed sprint each person
 * both wrote and checked in. Someone who did only one of the two isn't on that sprint's board.
 * Expert sprints have boards of their own and stay out of the overall one.
 */
export function buildBoard(facts: StandingsFacts, id: BoardId): Board | null {
  const realName = new Map(facts.users.map((u) => [u.id, u.display_name]));
  // The people the admin has on the rankings.
  const ranked = new Set(facts.users.filter((u) => u.in_standings).map((u) => u.id));
  if (id === "overall") {
    const per = new Map<string, SprintEntry[]>();
    for (const sprint of facts.sprints.filter((s) => s.status === "closed" && s.kind !== "expert")) {
      for (const [userId, entry] of sprintEntries(facts, sprint)) {
        if (!onBoard(entry)) continue;
        per.set(userId, [...(per.get(userId) ?? []), entry]);
      }
    }
    const rows = [...per].map(([userId, entries]) => ({
      id: userId,
      realName: realName.get(userId) ?? "",
      score: overallScore(entries.map((e) => e.result.score)),
      entries,
    }));
    return { id, title: "Overall", sprint: null, players: rank("overall", rows, ranked) };
  }
  const sprint = facts.sprints.find((s) => s.id === id);
  if (!sprint) return null;
  const rows = [...sprintEntries(facts, sprint)].filter(([, entry]) => onBoard(entry)).map(([userId, entry]) => ({
    id: userId,
    realName: realName.get(userId) ?? "",
    score: entry.result.score,
    entries: [entry],
  }));
  return { id, title: sprint.name, sprint, players: rank(`sprint-${sprint.id}`, rows, ranked) };
}

/** Which board a ?board= value names: a sprint id or "overall"; else the live sprint, else overall. */
export function pickBoard(facts: StandingsFacts, param: string | string[] | undefined): BoardId {
  const value = Array.isArray(param) ? param[0] : param;
  if (value === "overall") return "overall";
  const asId = Number(value);
  if (value && facts.sprints.some((s) => s.id === asId)) return asId;
  const live = facts.sprints.find((s) => ["writing", "verifying"].includes(s.status));
  return live ? live.id : "overall";
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** A player's writing and checking percentages, and their penalties, on a board (averaged and totalled on the overall one). */
export function playerSummary(p: Player, overall: boolean) {
  const w = p.entries.map((e) => e.result.writing).filter((x) => x !== null);
  const c = p.entries.map((e) => e.result.checking).filter((x) => x !== null);
  return {
    writing: avg(w.map((x) => x.percent)),
    checking: avg(c.map((x) => x.percent)),
    // On a sprint board, the counts behind the percentages.
    w: overall ? undefined : w[0],
    c: overall ? undefined : c[0],
    late: sum(w.map((x) => x.latePenalty)) + sum(c.map((x) => x.latePenalty)),
    rejected: sum(w.map((x) => x.rejectedPenalty)),
    sentBack: sum(w.map((x) => x.sentBackPenalty)),
    fixed: sum(w.map((x) => x.fixedPenalty)),
    modelBonus: sum(w.map((x) => x.modelBonus)),
    /** On an expert sprint's board, the models their questions fooled. */
    expert: overall ? undefined : (p.entries[0]?.result.expert ?? undefined),
  };
}
