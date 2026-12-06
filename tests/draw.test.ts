import { describe, expect, it } from "vitest";
import { drawCheckers, type DrawQuestion } from "../src/server/draw";

const q = (id: string, authorId: string, keep: string[] = []): DrawQuestion => ({ id, authorId, keep });

describe("drawCheckers", () => {
  it("gives every question two different checkers, never its setter", () => {
    const questions = ["a", "b", "c", "a", "b", "c"].map((author, i) => q(`q${i}`, author));
    for (let i = 0; i < 100; i++) {
      const result = drawCheckers(questions, ["a", "b", "c"]);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.slots).toHaveLength(questions.length);
      for (const slot of result.slots) {
        const author = questions.find((x) => x.id === slot.questionId)!.authorId;
        expect(slot.checkerIds).not.toContain(author);
        expect(new Set(slot.checkerIds).size).toBe(2);
      }
    }
  });

  it("only uses the team", () => {
    const result = drawCheckers([q("q1", "a"), q("q2", "z")], ["b", "c", "d"]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    for (const slot of result.slots) for (const c of slot.checkerIds) expect(["b", "c", "d"]).toContain(c);
  });

  it("balances the load", () => {
    const team = ["a", "b", "c", "d", "e"];
    const questions = Array.from({ length: 50 }, (_, i) => q(`q${i}`, team[i % 5]));
    const result = drawCheckers(questions, team);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const count = new Map(team.map((p) => [p, 0]));
    for (const slot of result.slots) slot.checkerIds.forEach((c) => count.set(c, count.get(c)! + 1));
    for (const n of count.values()) expect(n).toBe(20);
  });

  it("keeps existing checkers and fills only the empty slots, balancing against other work", () => {
    const load = new Map([["b", 10], ["c", 0], ["d", 0]]);
    const result = drawCheckers([q("q1", "a", ["b"]), q("q2", "a")], ["b", "c", "d"], { load });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.slots.find((s) => s.questionId === "q1")!.checkerIds[0]).toBe("b");
    // b is already busy, so q2 goes to the other two.
    expect([...result.slots.find((s) => s.questionId === "q2")!.checkerIds].sort()).toEqual(["c", "d"]);
  });

  it("says which question can't be covered", () => {
    const result = drawCheckers([q("q1", "c"), q("q2", "a")], ["a", "b"]);
    expect(result).toMatchObject({ ok: false, questionId: "q2" });
  });
});
