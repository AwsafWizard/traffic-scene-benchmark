import { describe, expect, it } from "vitest";
import { buildBoard } from "../src/app/standings/board";
import type { StandingsFacts } from "../src/server/pages";

const at = (h: number) => new Date(Date.UTC(2026, 10, 1, h));
const times = (n: number) => Array.from({ length: n }, () => at(1));

function facts(): StandingsFacts {
  const users = ["a", "b", "c"].map((id) => ({ id, display_name: id.toUpperCase(), active: true, in_standings: true }));
  return {
    sprints: [{
      id: 1, name: "Sprint 1", status: "closed", writing_started_at: at(0), writing_deadline: at(2), checking_deadline: null,
      checking_start: at(3), writing_end: at(3), checking_end: at(3),
    }],
    users,
    targets: users.map((u) => ({ sprint_id: 1, user_id: u.id, target: 10 })),
    written: [
      { sprint_id: 1, user_id: "a", written_at: times(10), handed_in_at: times(10), accepted: 0, flagged: 0 },
      { sprint_id: 1, user_id: "b", written_at: times(8), handed_in_at: times(8), accepted: 0, flagged: 0 },
      { sprint_id: 1, user_id: "c", written_at: times(5), handed_in_at: times(5), accepted: 0, flagged: 0 },
    ],
    checks: users.map((u) => ({ sprint_id: 1, user_id: u.id, assigned: 2, done_at: times(2), blind: 2, matches: 2, avg_seconds: 30 })),
    admin: [], models: [], corrections: [],
  } as StandingsFacts;
}

describe("people who did only one part", () => {
  const onePart = () => {
    const f = facts();
    // a only wrote, c only checked.
    f.checks = [{ sprint_id: 1, user_id: "b", assigned: 4, done_at: times(4), blind: 4, matches: 4, avg_seconds: 30 }];
    f.targets = f.targets.filter((t) => t.user_id !== "c");
    f.checks.push({ sprint_id: 1, user_id: "c", assigned: 4, done_at: times(4), blind: 4, matches: 4, avg_seconds: 30 });
    return f;
  };

  it("are left off the sprint's board and the overall one", () => {
    const f = onePart();
    expect(buildBoard(f, 1)!.players.map((p) => p.id)).toEqual(["b"]);
    expect(buildBoard(f, "overall")!.players.map((p) => p.id)).toEqual(["b"]);
  });

  it("still show while the sprint is being written, if they're writing", () => {
    const f = onePart();
    Object.assign(f.sprints[0], { status: "writing", checking_start: null });
    expect(buildBoard(f, 1)!.players.map((p) => p.id).sort()).toEqual(["a", "b"]);
  });
});

describe("who is on the rankings", () => {
  it("leave out anyone the admin took off, and rank the rest among themselves", () => {
    const f = facts();
    f.users[0].in_standings = false;
    for (const id of [1, "overall"] as const) {
      const board = buildBoard(f, id)!;
      expect(board.players.map((p) => [p.id, p.rank])).toEqual([["b", 1], ["c", 2]]);
    }
  });

  it("keep everyone else's name when someone is taken off", () => {
    const f = facts();
    const before = new Map(buildBoard(f, 1)!.players.map((p) => [p.id, p.name]));
    f.users[0].in_standings = false;
    for (const p of buildBoard(f, 1)!.players) expect(p.name).toBe(before.get(p.id));
  });

  it("rank everyone by default", () => {
    expect(buildBoard(facts(), 1)!.players.map((p) => p.id)).toEqual(["a", "b", "c"]);
  });
});
