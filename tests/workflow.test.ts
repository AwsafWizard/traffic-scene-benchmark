/**
 * End-to-end sprint workflow against a real Postgres: accounts, writing,
 * the checker draw, all three checking flows, blindness, concurrency, review,
 * statistics and export. Runs against a throwaway database next to the dev one
 * (start it with `npm run db:dev`); skipped when no database is reachable.
 */
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const ADMIN_URL = process.env.TEST_ADMIN_DATABASE_URL ?? "postgres://postgres:postgres@localhost:54329/postgres";
const TEST_DB = "dhakavqa_test";
const TEST_URL = ADMIN_URL.replace(/\/[^/]*$/, `/${TEST_DB}`);

async function databaseReachable(): Promise<boolean> {
  const probe = postgres(ADMIN_URL, { max: 1, connect_timeout: 2, onnotice: () => {} });
  try {
    await probe`select 1`;
    return true;
  } catch {
    return false;
  } finally {
    await probe.end();
  }
}

const reachable = await databaseReachable();

describe.skipIf(!reachable)("sprint workflow", () => {
  // Loaded after DATABASE_URL points at the test database.
  let m: {
    sql: typeof import("../src/server/db").sql;
    users: typeof import("../src/server/users");
    sprints: typeof import("../src/server/sprints");
    questions: typeof import("../src/server/questions");
    checks: typeof import("../src/server/checks");
    stats: typeof import("../src/server/stats");
    exporter: typeof import("../src/server/export");
    taxonomy: typeof import("../src/server/taxonomy");
    models: typeof import("../src/server/models");
    videos: typeof import("../src/server/videos");
    transfer: typeof import("../src/server/transfer");
  };
  const ids: Record<string, string> = {};
  let sprintId = 0;
  const subtype: Record<string, number> = {};
  const question: Record<string, string> = {};
  /** Drawn on ann's first question, and followed through checking and export. */
  const MARKS = [
    { kind: "box", color: "red", x: 0.1, y: 0.2, w: 0.3, h: 0.25 },
    { kind: "pen", color: "cyan", points: [[0.5, 0.5], [0.6, 0.55], [0.7, 0.5]] },
  ];

  beforeAll(async () => {
    const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
    await admin.unsafe(`drop database if exists ${TEST_DB} with (force)`);
    await admin.unsafe(`create database ${TEST_DB}`);
    await admin.end();

    const setup = postgres(TEST_URL, { max: 1, onnotice: () => {} });
    const dir = path.join(__dirname, "..", "db", "migrations");
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      await setup.unsafe(fs.readFileSync(path.join(dir, file), "utf8"));
    }
    await setup.end();

    process.env.DATABASE_URL = TEST_URL;
    m = {
      sql: (await import("../src/server/db")).sql,
      users: await import("../src/server/users"),
      sprints: await import("../src/server/sprints"),
      questions: await import("../src/server/questions"),
      checks: await import("../src/server/checks"),
      stats: await import("../src/server/stats"),
      exporter: await import("../src/server/export"),
      taxonomy: await import("../src/server/taxonomy"),
      models: await import("../src/server/models"),
      videos: await import("../src/server/videos"),
      transfer: await import("../src/server/transfer"),
    };
    for (const row of await m.sql<{ id: number; code: string }[]>`select id, code from subtypes`) subtype[row.code] = row.id;
  });

  afterAll(async () => {
    await m?.sql.end();
  });

  it("creates the admin and four annotators with one-time passwords", async () => {
    const [admin] = await m.sql<{ id: string }[]>`
      insert into users (username, display_name, role, password_hash) values ('admin', 'Admin', 'admin', 'x') returning id`;
    ids.admin = admin.id;
    for (const name of ["ann", "bob", "cat", "dan"]) {
      const result = await m.users.createAnnotator(ids.admin, name, name.toUpperCase());
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.password).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);
        const [row] = await m.sql<{ id: string; password_hash: string }[]>`select id, password_hash from users where username = ${name}`;
        expect(row.password_hash).not.toContain(result.password);
        ids[name] = row.id;
      }
    }
    expect((await m.users.createAnnotator(ids.admin, "ANN", "Dup")).ok).toBe(false);
    await expect(
      m.sql`insert into users (username, display_name, role, password_hash) values ('admin2', 'A2', 'admin', 'x')`,
    ).rejects.toThrow();
  });

  it("sets up a sprint and starts writing", async () => {
    const created = await m.sprints.createSprint(ids.admin, "Pilot", 50);
    sprintId = created.id!;
    const topics = [
      ["ann", "1.1"],
      ["bob", "1.4"],
      ["cat", "5.4"],
      ["dan", "8.1"],
    ] as const;
    for (const [who, code] of topics) {
      const [st] = await m.sql<{ category_id: number }[]>`select category_id from subtypes where id = ${subtype[code]}`;
      const result = await m.sprints.addAssignment(ids.admin, sprintId, {
        annotatorId: ids[who],
        categoryId: st.category_id,
        subtypeId: subtype[code],
        target: 2,
      });
      expect(result).toEqual({ ok: true });
    }
    expect(await m.sprints.startWriting(ids.admin, sprintId)).toEqual({ ok: true });
    const second = await m.sprints.createSprint(ids.admin, "Second", 10);
    expect((await m.sprints.startWriting(ids.admin, second.id!)).ok).toBe(false);
  });

  it("lets annotators write only on their topics, with tagged images", async () => {
    const tags = await m.sql<{ id: number; group: string }[]>`
      select t.id, g.name as group from tags t join tag_groups g on g.id = t.group_id where g.required`;
    const required = [tags.find((t) => t.group === "View")!.id, tags.find((t) => t.group === "Time of day")!.id];

    for (const who of ["ann", "bob", "cat", "dan"]) {
      const [image] = await m.sql<{ id: string }[]>`
        insert into images (uploader_id, storage, storage_key, format) values (${ids[who]}, 'local', ${`${who}.png`}, 'png') returning id`;
      ids[`${who}_image`] = image.id;
      const { topics } = await m.questions.myTopics(ids[who]);
      expect(topics).toHaveLength(1);
      const topic = topics[0];
      const input = (n: number) => ({
        subtypeId: topic.subtypes[0].id,
        imageId: image.id,
        prompt: `${who} question ${n}`,
        options: ["Yes", "No", "Can't say"],
        correctIndex: 0,
        marks: who === "ann" && n === 1 ? MARKS : undefined,
      });

      const untagged = await m.questions.createQuestion(ids[who], topic.id, input(0));
      expect(untagged).toMatchObject({ ok: false, error: expect.stringContaining("Tag the image") });
      expect((await m.questions.setImageTags(ids[who], image.id, required)).ok).toBe(true);

      for (const n of [1, 2]) {
        const result = await m.questions.createQuestion(ids[who], topic.id, input(n));
        expect(result.ok).toBe(true);
        question[`${who}${n}`] = result.id!;
      }
    }

    // Codes: setter number, subtype, then the setter's count in that subtype.
    const codes = await m.sql<{ id: string; code: string }[]>`select id, code from questions`;
    const codeOf = (id: string) => codes.find((c) => c.id === id)?.code;
    expect(codeOf(question.ann1)).toBe("01-1.1-001");
    expect(codeOf(question.ann2)).toBe("01-1.1-002");
    expect(codeOf(question.dan2)).toBe("04-8.1-002");

    // Marks are saved with the question; malformed ones are refused.
    expect((await m.questions.getQuestion(question.ann1))?.marks).toEqual(MARKS);
    expect((await m.questions.getQuestion(question.ann2))?.marks).toEqual([]);
    expect((await m.questions.createQuestion(ids.ann, (await m.questions.myTopics(ids.ann)).topics[0].id, {
      subtypeId: subtype["1.1"], imageId: ids.ann_image, prompt: "x", options: ["a", "b"], correctIndex: 0,
      marks: [{ kind: "box", color: "purple", x: 0, y: 0, w: 0.5, h: 0.5 }],
    })).ok).toBe(false);

    // Someone else's topic, a wrong subtype, someone else's image.
    const { topics: annTopics } = await m.questions.myTopics(ids.ann);
    expect((await m.questions.createQuestion(ids.bob, annTopics[0].id, {
      subtypeId: subtype["1.1"], imageId: ids.bob_image, prompt: "x", options: ["a", "b"], correctIndex: 0,
    })).ok).toBe(false);
    expect((await m.questions.createQuestion(ids.ann, annTopics[0].id, {
      subtypeId: subtype["1.2"], imageId: ids.ann_image, prompt: "x", options: ["a", "b"], correctIndex: 0,
    })).ok).toBe(false);
    expect((await m.questions.createQuestion(ids.ann, annTopics[0].id, {
      subtypeId: subtype["1.1"], imageId: ids.bob_image, prompt: "x", options: ["a", "b"], correctIndex: 0,
    })).ok).toBe(false);
    // Content rules.
    expect(m.questions.validateQuestionContent({ prompt: "q", options: ["a"], correctIndex: 0 }).ok).toBe(false);
    expect(m.questions.validateQuestionContent({ prompt: "q", options: ["a", "A"], correctIndex: 0 }).ok).toBe(false);
    expect(m.questions.validateQuestionContent({ prompt: "q", options: ["a", "b"], correctIndex: 2 }).ok).toBe(false);
  });

  it("assigns every C and I question two checkers from the team, never its setter, and hands out checks", async () => {
    // No team yet: nothing to draw from.
    expect((await m.sprints.drawSprintCheckers(ids.admin, sprintId)).ok).toBe(false);
    expect(await m.sprints.setSprintTeam(ids.admin, sprintId, [ids.ann, ids.bob, ids.cat, ids.dan])).toEqual({ ok: true });
    expect(await m.sprints.drawSprintCheckers(ids.admin, sprintId)).toEqual({ ok: true, drawn: 6 });
    const rows = await m.sprints.sprintGroundingRows(sprintId);
    // Ann's questions are V only: nothing to check, so they aren't listed.
    expect(rows).toHaveLength(6);
    for (const r of rows) {
      expect(r.checkers).toHaveLength(2);
      expect(r.checkers.map((c) => c.id)).not.toContain(r.author_id);
    }
    // Picks that break the rules are refused: the setter, the other slot's checker, someone off the team.
    const bobQ = rows.find((r) => r.author_id === ids.bob)!;
    expect((await m.sprints.setQuestionChecker(ids.admin, bobQ.id, 1, ids.bob)).ok).toBe(false);
    expect((await m.sprints.setQuestionChecker(ids.admin, bobQ.id, 1, bobQ.checkers[1].id)).ok).toBe(false);
    const free = [ids.ann, ids.cat, ids.dan].find((p) => !bobQ.checkers.some((c) => c.id === p))!;
    expect(await m.sprints.setSprintTeam(ids.admin, sprintId, [ids.ann, ids.bob, ids.cat, ids.dan].filter((p) => p !== free))).toEqual({ ok: true });
    expect((await m.sprints.setQuestionChecker(ids.admin, bobQ.id, 1, free)).ok).toBe(false);
    // Taking someone off the team before verification takes them off their questions; fill those in again.
    expect(await m.sprints.setSprintTeam(ids.admin, sprintId, [ids.ann, ids.bob, ids.cat, ids.dan])).toEqual({ ok: true });
    expect(await m.sprints.setQuestionChecker(ids.admin, bobQ.id, 1, free)).toEqual({ ok: true });
    const taken = (await m.sprints.sprintGroundingRows(sprintId)).find((r) => r.id === bobQ.id)!.checkers[1].id;
    expect(await m.sprints.setSprintTeam(ids.admin, sprintId, [ids.ann, ids.bob, ids.cat, ids.dan].filter((p) => p !== taken))).toEqual({ ok: true });
    expect((await m.sprints.startVerification(ids.admin, sprintId)).ok).toBe(false);
    expect(await m.sprints.setSprintTeam(ids.admin, sprintId, [ids.ann, ids.bob, ids.cat, ids.dan])).toEqual({ ok: true });
    const filled = await m.sprints.drawSprintCheckers(ids.admin, sprintId, { onlyMissing: true });
    expect(filled.ok && filled.drawn).toBeGreaterThan(0);
    const after = (await m.sprints.sprintGroundingRows(sprintId)).find((r) => r.id === bobQ.id)!;
    expect(after.checkers.find((c) => c.slot === 1)!.id).toBe(free);
    expect(after.checkers).toHaveLength(2);

    expect(await m.sprints.startVerification(ids.admin, sprintId)).toEqual({ ok: true });
    const counts = await m.sql<{ verifiability: string; n: number }[]>`
      select q.verifiability, count(c.id)::int as n from questions q join checks c on c.question_id = q.id
      group by q.verifiability`;
    const byV = Object.fromEntries(counts.map((c) => [c.verifiability, c.n]));
    expect(byV).toEqual({ C: 8, I: 4 });
    // Writing is now locked.
    const topics = await m.sprints.sprintAssignments(sprintId, ids.ann);
    expect((await m.questions.createQuestion(ids.ann, topics[0].id, {
      subtypeId: subtype["1.1"], imageId: ids.ann_image, prompt: "late", options: ["a", "b"], correctIndex: 0,
    })).ok).toBe(false);
  });

  async function checkFor(questionKey: string) {
    return m.sql<{ id: string; checker_id: string }[]>`
      select id, checker_id from checks where question_id = ${question[questionKey]} order by created_at, id`;
  }
  const status = async (key: string) =>
    (await m.sql<{ status: string; resolution: string | null }[]>`select status, resolution from questions where id = ${question[key]}`)[0];

  it("V: skips grounding and is accepted on the setter's answer", async () => {
    for (const key of ["ann1", "ann2"]) {
      expect(await checkFor(key)).toHaveLength(0);
      expect(await status(key)).toEqual({ status: "accepted", resolution: "unchecked" });
    }
  });

  it("C: stays blind; all three must agree", async () => {
    const [a, b] = await checkFor("bob1");
    expect(await m.checks.submitBlind(a.checker_id, a.id, "a", "")).toMatchObject({ ok: true });
    const done = await m.checks.getTask(a.checker_id, a.id);
    expect(done?.step).toBe("done");
    expect(JSON.stringify(done)).not.toContain('"setter"');
    expect((await status("bob1")).status).toBe("checking");
    expect(await m.checks.submitBlind(b.checker_id, b.id, "a", "")).toMatchObject({ ok: true });
    expect(await status("bob1")).toEqual({ status: "accepted", resolution: "agreed" });

    const [c, d] = await checkFor("bob2");
    expect(await m.stats.groundingAgreement(sprintId)).toEqual({ agreed: 1, disagreed: 0, waiting: 5, half_agreed: 0, half_disagreed: 0 });
    await m.checks.submitBlind(c.checker_id, c.id, "a", "");
    expect(await m.stats.groundingAgreement(sprintId)).toEqual({ agreed: 1, disagreed: 0, waiting: 5, half_agreed: 1, half_disagreed: 0 });
    await m.checks.submitBlind(d.checker_id, d.id, "b", "");
    expect(await m.stats.groundingAgreement(sprintId)).toEqual({ agreed: 1, disagreed: 1, waiting: 4, half_agreed: 0, half_disagreed: 0 });
    expect(await status("bob2")).toEqual({ status: "flagged", resolution: "disagreed" });
  });

  it("refuses work from someone who isn't the checker, and double answers", async () => {
    const [a] = await checkFor("dan1");
    expect((await m.checks.submitBlind(ids.dan, a.id, "a", "")).ok).toBe(false);
    expect(await m.checks.getTask(ids.dan, a.id)).toBeNull();
    const [done] = await checkFor("bob1");
    expect((await m.checks.submitBlind(done.checker_id, done.id, "b", "")).ok).toBe(false);
  });

  it("I: whoever answers first is second; the third sees both; both must say yes", async () => {
    const [a, b] = await checkFor("cat1");
    // Both answer at the same moment: exactly one becomes second.
    const results = await Promise.all([
      m.checks.submitBlind(a.checker_id, a.id, "b", ""),
      m.checks.submitBlind(b.checker_id, b.id, "a", ""),
    ]);
    expect(results).toMatchObject([{ ok: true }, { ok: true }]);
    const roles = await m.sql<{ id: string; role: string }[]>`select id, role from checks where question_id = ${question.cat1}`;
    expect(roles.map((r) => r.role).sort()).toEqual(["second", "third"]);
    const second = roles.find((r) => r.role === "second")!;
    const third = roles.find((r) => r.role === "third")!;
    const secondChecker = second.id === a.id ? a.checker_id : b.checker_id;
    const thirdChecker = third.id === a.id ? a.checker_id : b.checker_id;

    const secondView = await m.checks.getTask(secondChecker, second.id);
    expect(secondView?.step).toBe("judgment");
    if (secondView?.step === "judgment") expect(secondView.second).toBeUndefined();
    const thirdView = await m.checks.getTask(thirdChecker, third.id);
    if (thirdView?.step === "judgment") expect(thirdView.second).toBeDefined();
    else throw new Error("third should be at the judgment step");

    expect(await m.checks.submitJudgment(secondChecker, second.id, "agree", "", null)).toMatchObject({ ok: true });
    expect((await status("cat1")).status).toBe("checking");
    expect((await m.checks.submitJudgment(thirdChecker, third.id, "not_all_agree", "Too sure", null)).ok).toBe(false); // odd one needed
    expect(await m.checks.submitJudgment(thirdChecker, third.id, "all_agree", "", null)).toMatchObject({ ok: true });
    expect(await status("cat1")).toEqual({ status: "accepted", resolution: "agreed" });

    const [c, d] = await checkFor("cat2");
    await m.checks.submitBlind(c.checker_id, c.id, "a", "");
    await m.checks.submitJudgment(c.checker_id, c.id, "disagree", "It's ambiguous", null);
    await m.checks.submitBlind(d.checker_id, d.id, "a", "");
    await m.checks.submitJudgment(d.checker_id, d.id, "not_all_agree", "Second disagreed", "second");
    expect(await status("cat2")).toEqual({ status: "flagged", resolution: "second_disagreed" });
    expect(await m.stats.groundingAgreement(sprintId)).toEqual({ agreed: 2, disagreed: 2, waiting: 2, half_agreed: 0, half_disagreed: 0 });
  });

  it("queues show what's left, second steps first", async () => {
    const [a] = await checkFor("dan1");
    const [{ code }] = await m.sql<{ code: string }[]>`select code from questions where id = (select question_id from checks where id = ${a.id})`;
    const queue = await m.checks.myQueue(a.checker_id);
    expect(queue.todo.find((t) => t.check_id === a.id)).toMatchObject({ step: "blind", code });
    expect(await m.checks.getTask(a.checker_id, a.id)).toMatchObject({ code });
  });

  it("lets the admin send back, the setter fix and resubmit, and the admin accept", async () => {
    // Only flagged questions go back to the setter.
    expect((await m.questions.reviewQuestion(ids.admin, question.ann1, "send_back", { note: "Recount" })).ok).toBe(false);
    expect((await m.questions.reviewQuestion(ids.admin, question.bob2, "send_back", {})).ok).toBe(false); // note required
    expect(await m.questions.reviewQuestion(ids.admin, question.bob2, "send_back", { note: "Recount" })).toEqual({ ok: true });
    const fixed = await m.questions.updateQuestion(ids.bob, question.bob2, {
      subtypeId: subtype["1.4"], imageId: ids.bob_image, prompt: "bob question 2 (fixed)", options: ["Yes", "No", "Can't say"], correctIndex: 1,
    });
    expect(fixed).toEqual({ ok: true });
    expect(await m.questions.resubmitQuestion(ids.bob, question.bob2)).toEqual({ ok: true });
    expect((await status("bob2")).status).toBe("flagged");
    expect(await m.questions.reviewQuestion(ids.admin, question.bob2, "accept", {})).toEqual({ ok: true });
    expect((await status("bob2")).status).toBe("accepted");
    // Fixing must keep the option count, so recorded answers still point at the same options.
    expect((await m.questions.reviewQuestion(ids.admin, question.bob2, "fix", { options: ["a", "b"] })).ok).toBe(false);
  });

  it("drops with a reason the setter can act on: fix, resubmit, back to review", async () => {
    expect((await m.questions.reviewQuestion(ids.admin, question.ann2, "drop", {})).ok).toBe(false); // reason required
    expect(await m.questions.reviewQuestion(ids.admin, question.ann2, "drop", { note: "Blurry image" })).toEqual({ ok: true });
    expect(await status("ann2")).toMatchObject({ status: "dropped" });
    // Only the setter can fix it.
    const input = { subtypeId: subtype["1.1"], imageId: ids.ann_image, prompt: "ann question 2 (sharper)", options: ["Yes", "No"], correctIndex: 1 };
    expect((await m.questions.updateQuestion(ids.bob, question.ann2, input)).ok).toBe(false);
    expect(await m.questions.updateQuestion(ids.ann, question.ann2, input)).toEqual({ ok: true });
    expect(await m.questions.resubmitQuestion(ids.ann, question.ann2)).toEqual({ ok: true });
    expect(await status("ann2")).toMatchObject({ status: "flagged" });
    expect(await m.questions.reviewQuestion(ids.admin, question.ann2, "accept", {})).toEqual({ ok: true });
  });

  it("lets the setter edit a flagged question, which the same checkers then answer afresh", async () => {
    const before = await checkFor("cat2");
    const input = { subtypeId: subtype["5.4"], imageId: ids.cat_image, prompt: "cat question 2 (clearer)", options: ["Yes", "No", "Not sure"], correctIndex: 0 };
    expect((await m.questions.updateQuestion(ids.ann, question.cat2, input)).ok).toBe(false); // not the setter
    expect(await m.questions.updateQuestion(ids.cat, question.cat2, input)).toEqual({ ok: true, rechecking: true });
    expect(await status("cat2")).toEqual({ status: "checking", resolution: null });

    const after = await m.sql<{ id: string; checker_id: string; role: string | null; blind_choice: string | null; option_order: string[] }[]>`
      select id, checker_id, role, blind_choice, option_order from checks where question_id = ${question.cat2}`;
    expect(after.map((c) => c.checker_id).sort()).toEqual(before.map((c) => c.checker_id).sort());
    expect(after.every((c) => c.role === null && c.blind_choice === null && c.option_order.length === 3)).toBe(true);
    // Its old answers no longer count: it's waiting again.
    expect(await m.stats.groundingAgreement(sprintId)).toMatchObject({ disagreed: 1, waiting: 3 });
    // A page still open on the old version can't answer the new one.
    expect((await m.checks.submitBlind(before[0].checker_id, before[0].id, "a", "")).ok).toBe(false);
    const [history] = await m.sql<{ details: { old_checks: unknown[] } }[]>`
      select details from audit_log where action = 'question.edit_resubmit' and target = ${question.cat2}`;
    expect(history.details.old_checks).toHaveLength(2);

    const [c, d] = after;
    await m.checks.submitBlind(c.checker_id, c.id, "a", "");
    await m.checks.submitJudgment(c.checker_id, c.id, "disagree", "Still ambiguous", null);
    await m.checks.submitBlind(d.checker_id, d.id, "a", "");
    await m.checks.submitJudgment(d.checker_id, d.id, "not_all_agree", "Second disagreed", "second");
    expect(await status("cat2")).toEqual({ status: "flagged", resolution: "second_disagreed" });

    // Accepted questions are final.
    expect((await m.questions.updateQuestion(ids.cat, question.cat1, { ...input, prompt: "late change" })).ok).toBe(false);
  });

  it("reports statistics and agreement", async () => {
    const o = await m.stats.overview(sprintId);
    expect(o.status.total).toBe(8);
    expect(o.status.accepted).toBe(5);
    expect(o.status.flagged).toBe(1);
    expect(o.agreement.C.complete).toBe(2);
    expect(o.agreement.C.allAgree).toBe(1);
    expect(o.agreement.I.accepted).toBe(1);
    expect(o.agreement.V.checked).toBe(0);
    const table = await m.stats.annotatorTable(sprintId);
    expect(table.find((r) => r.id === ids.ann)?.written).toBe(2);
    const detail = await m.stats.questionDetail(question.cat1);
    expect(detail?.checks).toHaveLength(2);
  });

  it("shows what each baseliner answered on the question's page, not a question only shown to them", async () => {
    const [q] = await m.sql<{ correct_option: string }[]>`select correct_option from questions where id = ${question.cat1}`;
    const [done, waiting] = await m.sql<{ id: string }[]>`
      insert into users (username, display_name, role, password_hash)
      values ('base1', 'Base One', 'baseliner', 'x'), ('base2', 'Base Two', 'baseliner', 'x') returning id`;
    await m.sql`insert into human_baseliners (user_id, grp) values (${done.id}, 'hsc'), (${waiting.id}, 'below_hsc')`;
    await m.sql`
      insert into human_baseline_answers (user_id, question_id, option_order, chosen_option, shown_at, answered_at) values
        (${done.id}, ${question.cat1}, '["a","b"]', ${q.correct_option}, now() - interval '12 seconds', now()),
        (${waiting.id}, ${question.cat1}, '["b","a"]', null, now(), null)`;
    const answers = (await m.stats.questionDetail(question.cat1))!.baselineAnswers;
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ user_id: done.id, name: "Base One", grp: "hsc", chosen_option: q.correct_option });
    expect(answers[0].answered_at.getTime() - answers[0].shown_at.getTime()).toBe(12_000);
    await m.sql`delete from users where id in (${done.id}, ${waiting.id})`;
  });

  it("draws a model sample covering every subtype", async () => {
    const result = await m.sprints.drawModelSample(ids.admin, sprintId);
    expect(result.ok).toBe(true);
    const covered = await m.sql<{ n: number }[]>`
      select count(distinct q.subtype_id)::int as n from model_samples ms join questions q on q.id = ms.question_id
      where ms.sprint_id = ${sprintId}`;
    expect(covered[0].n).toBe(4);
  });

  it("exports JSON records and safe CSV", async () => {
    const records = await m.exporter.exportRecords({ sprintId, status: "accepted" });
    expect(records).toHaveLength(5);
    expect(records[0]).toMatchObject({ options: expect.any(Array), checks: expect.any(Array), tags: expect.any(Object) });
    const marked = records.find((r) => r.id === question.ann1)!;
    expect(marked.marks).toEqual(MARKS);
    expect(m.exporter.toCsv([marked])).toContain('""kind"":""box""');
    const csv = m.exporter.toCsv([{ ...records[0], question: "=HYPERLINK(\"x\")" }]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it("adds a grounder to the sprint during verification, who takes over a checker's unanswered checks", async () => {
    const created = await m.users.createAnnotator(ids.admin, "gil", "Gil");
    expect(created.ok).toBe(true);
    const [gil] = await m.sql<{ id: string }[]>`select id from users where username = 'gil'`;

    expect(await m.sprints.addSprintGrounder(ids.admin, sprintId, gil.id)).toEqual({ ok: true });
    expect(await m.sprints.groundsOnly(gil.id)).toBe(true);
    expect(await m.sprints.groundsOnly(ids.ann)).toBe(false);
    // A writer in this sprint can't also be a grounder in it.
    expect((await m.sprints.addSprintGrounder(ids.admin, sprintId, ids.ann)).ok).toBe(false);

    // Grounding is per sprint: Gil can still write in the next one, and a
    // grounder there can't be given a topic in it.
    const [next] = await m.sql<{ id: number }[]>`select id from sprints where name = 'Second'`;
    const [st] = await m.sql<{ category_id: number }[]>`select category_id from subtypes where id = ${subtype["1.1"]}`;
    const topic = (who: string) => ({ annotatorId: who, categoryId: st.category_id, subtypeId: subtype["1.1"], target: 1 });
    expect(await m.sprints.addAssignment(ids.admin, next.id, topic(gil.id))).toEqual({ ok: true });
    expect((await m.sprints.addSprintGrounder(ids.admin, next.id, gil.id)).ok).toBe(false);
    expect(await m.sprints.addSprintGrounder(ids.admin, next.id, ids.bob)).toEqual({ ok: true });
    expect((await m.sprints.addAssignment(ids.admin, next.id, topic(ids.bob))).ok).toBe(false);

    const [open] = await checkFor("dan1");
    const dan1 = (await m.sprints.sprintGroundingRows(sprintId)).find((r) => r.id === question.dan1)!;
    const slot = dan1.checkers.find((c) => c.id === open.checker_id)!.slot;
    const answeredBefore = await m.sql<{ id: string }[]>`
      select c.id from checks c join questions q on q.sprint_id = ${sprintId} and q.id = c.question_id
      where c.checker_id = ${open.checker_id} and c.blind_choice is not null`;
    // Grounders join the team.
    expect((await m.sprints.sprintTeam(sprintId)).some((t) => t.id === gil.id)).toBe(true);

    expect(await m.sprints.setQuestionChecker(ids.admin, question.dan1, slot, gil.id)).toEqual({ ok: true });
    const [moved] = await m.sql<{ checker_id: string }[]>`select checker_id from checks where id = ${open.id}`;
    expect(moved.checker_id).toBe(gil.id);
    expect((await m.checks.myQueue(gil.id)).todo.some((t) => t.check_id === open.id)).toBe(true);
    expect((await m.checks.myQueue(open.checker_id)).todo.some((t) => t.check_id === open.id)).toBe(false);
    // What the old checker already answered stays theirs.
    for (const c of answeredBefore) {
      const [row] = await m.sql<{ checker_id: string }[]>`select checker_id from checks where id = ${c.id}`;
      expect(row.checker_id).toBe(open.checker_id);
    }
    // The question's setter still can't be swapped in.
    expect((await m.sprints.setQuestionChecker(ids.admin, question.dan1, slot, ids.dan)).ok).toBe(false);
    // A grounder holding a checker slot can't be removed from the sprint.
    expect((await m.sprints.removeSprintGrounder(ids.admin, sprintId, gil.id)).ok).toBe(false);
    // Nor taken off the team while they have checks to answer.
    const everyone = (await m.sprints.sprintTeam(sprintId)).map((t) => t.id);
    expect((await m.sprints.setSprintTeam(ids.admin, sprintId, everyone.filter((p) => p !== gil.id))).ok).toBe(false);
  });

  it("sets separate writing and checking deadlines, until the sprint closes", async () => {
    const writing = new Date("2026-12-10T12:00:00Z");
    const checking = new Date("2026-12-20T12:00:00Z");
    expect((await m.sprints.setSprintDeadlines(ids.admin, sprintId, checking, writing)).ok).toBe(false);
    expect((await m.sprints.setSprintDeadlines(ids.admin, sprintId, new Date("nope"), null)).ok).toBe(false);
    expect(await m.sprints.setSprintDeadlines(ids.admin, sprintId, writing, checking)).toEqual({ ok: true });
    const saved = await m.sprints.getSprint(sprintId);
    expect(saved?.writing_deadline?.toISOString()).toBe(writing.toISOString());
    expect(saved?.checking_deadline?.toISOString()).toBe(checking.toISOString());
    // Either one can be cleared.
    expect(await m.sprints.setSprintDeadlines(ids.admin, sprintId, null, checking)).toEqual({ ok: true });
    expect((await m.sprints.getSprint(sprintId))?.writing_deadline).toBeNull();
  });

  it("closes the sprint and stops further checking", async () => {
    expect(await m.sprints.closeSprint(ids.admin, sprintId)).toEqual({ ok: true });
    const [a] = await checkFor("dan1");
    expect((await m.checks.submitBlind(a.checker_id, a.id, "a", "")).ok).toBe(false);
    expect((await m.sprints.setSprintDeadlines(ids.admin, sprintId, null, null)).ok).toBe(false);
  });

  it("revoking ends the annotator's sessions", async () => {
    await m.sql`insert into sessions (id, user_id, expires_at) values ('t1', ${ids.dan}, now() + interval '1 day')`;
    await m.users.setAnnotatorActive(ids.admin, ids.dan, false);
    const [row] = await m.sql<{ n: number }[]>`select count(*)::int as n from sessions where user_id = ${ids.dan}`;
    expect(row.n).toBe(0);
  });

  it("deleting a subtype moves its questions and topic to Uncategorised, and they can be filed again", async () => {
    const [u] = await m.sql<{ id: number; category_id: number }[]>`select id, category_id from subtypes where system`;
    const result = await m.taxonomy.deleteSubtype(subtype["8.1"]);
    expect(result).toEqual({ ok: true, questions: 2, topics: 1 });
    const moved = await m.sql<{ subtype_id: number; former_subtype: string; verifiability: string }[]>`
      select subtype_id, former_subtype, verifiability from questions where id in ${m.sql([question.dan1, question.dan2])}`;
    expect(moved.every((q) => q.subtype_id === u.id && q.former_subtype.startsWith("8.1 "))).toBe(true);
    const [kept] = await m.sql<{ code: string }[]>`select code from questions where id = ${question.dan1}`;
    expect(kept.code).toBe("04-8.1-001");
    const [topic] = await m.sql<{ category_id: number; subtype_id: number }[]>`
      select category_id, subtype_id from assignments where annotator_id = ${ids.dan} and sprint_id = ${sprintId}`;
    expect(topic).toEqual({ category_id: u.category_id, subtype_id: u.id });
    expect((await m.stats.questionDetail(question.dan1))?.uncategorised).toBe(true);

    expect((await m.taxonomy.deleteSubtype(u.id)).ok).toBe(false);
    expect((await m.taxonomy.deleteCategory(u.category_id)).ok).toBe(false);

    // Checked questions keep the verifiability they were checked under.
    // Dan has no topic on 8.2, so the question stays under his Uncategorised one.
    expect(await m.taxonomy.moveQuestionToSubtype(question.dan1, subtype["8.2"])).toEqual({ ok: true, from: "04-8.1-001", to: "04-8.2-001", noTopic: true });
    const [filed] = await m.sql<{ subtype_id: number; former_subtype: string | null; verifiability: string }[]>`
      select subtype_id, former_subtype, verifiability from questions where id = ${question.dan1}`;
    expect(filed).toEqual({ subtype_id: subtype["8.2"], former_subtype: null, verifiability: moved[0].verifiability });
  });

  it("moving a question files it under the setter's topic on the new subtype, so topic counts follow it", async () => {
    const [st] = await m.sql<{ category_id: number }[]>`select category_id from subtypes where id = ${subtype["1.2"]}`;
    // The sprint is closed by now, so the second topic goes in directly.
    const [extra] = await m.sql<{ id: number }[]>`
      insert into assignments (sprint_id, annotator_id, category_id, subtype_id, target)
      values (${sprintId}, ${ids.ann}, ${st.category_id}, ${subtype["1.2"]}, 2) returning id`;
    const written = async () =>
      Object.fromEntries((await m.sprints.sprintAssignments(sprintId, ids.ann)).map((a) => [a.subtype_id, a.written]));
    const before = await written();
    expect(before[subtype["1.2"]]).toBe(0);

    const moved = await m.taxonomy.moveQuestionToSubtype(question.ann1, subtype["1.2"]);
    expect(moved).toMatchObject({ ok: true, noTopic: false });
    const [filed] = await m.sql<{ assignment_id: number }[]>`select assignment_id from questions where id = ${question.ann1}`;
    expect(filed.assignment_id).toBe(extra.id);
    const after = await written();
    expect(after[subtype["1.2"]]).toBe(1);
    expect(after[subtype["1.1"]]).toBe(before[subtype["1.1"]] - 1);

    // Questions moved before the fix stayed on their old topic: the migration re-files them.
    const [old] = await m.sql<{ id: number }[]>`
      select id from assignments where sprint_id = ${sprintId} and annotator_id = ${ids.ann} and subtype_id = ${subtype["1.1"]}`;
    await m.sql`update questions set assignment_id = ${old.id} where id = ${question.ann1}`;
    expect((await written())[subtype["1.2"]]).toBe(0);
    await m.sql.unsafe(fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "0015_refile_moved_questions.sql"), "utf8"));
    expect(await written()).toEqual(after);

    // And back again.
    expect((await m.taxonomy.moveQuestionToSubtype(question.ann1, subtype["1.1"])).ok).toBe(true);
    expect(await written()).toEqual(before);
    await m.sql`delete from assignments where id = ${extra.id}`;
  });

  it("deletes a type only once its subtypes are gone", async () => {
    const [category] = await m.sql<{ id: number }[]>`insert into categories (code, name) values ('T', 'Temp') returning id`;
    const [st] = await m.sql<{ id: number }[]>`
      insert into subtypes (category_id, code, name, verifiability) values (${category.id}, 'T.1', 'Temp', 'V') returning id`;
    expect((await m.taxonomy.deleteCategory(category.id)).ok).toBe(false);
    expect((await m.taxonomy.deleteSubtype(st.id)).ok).toBe(true);
    expect((await m.taxonomy.deleteCategory(category.id)).ok).toBe(true);
  });

  it("deleting a model removes its answers", async () => {
    const [model] = await m.sql<{ id: number }[]>`insert into models (name, provider) values ('Temp model', 'Test') returning id`;
    await m.sql`insert into model_answers (question_id, model_id, chosen_option, source) values (${question.ann1}, ${model.id}, 'a', 'manual')`;
    expect((await m.models.listModels()).find((x) => x.id === model.id)?.answers).toBe(1);
    expect(await m.models.deleteModel(ids.admin, model.id)).toEqual({ ok: true });
    const [left] = await m.sql<{ n: number }[]>`select count(*)::int as n from model_answers where model_id = ${model.id}`;
    expect(left.n).toBe(0);
    expect((await m.models.deleteModel(ids.admin, model.id)).ok).toBe(false);
  });

  it("keeps a video library and counts the frames taken from each video", async () => {
    const repo = "team/dhaka-videos";
    const files = [
      { path: "mirpur/a.mp4", size: 3_000_000_000 },
      { path: "mirpur/b.mp4", size: null },
      { path: "mirpur/night/c.mp4", size: 10 },
      { path: "top.mp4", size: 10 },
    ];
    expect(m.videos.splitPath("mirpur/night/c.mp4")).toEqual({ folder: "mirpur / night", name: "c.mp4" });
    expect(await m.videos.addVideos(ids.admin, repo, files)).toBe(4);
    expect(await m.videos.addVideos(ids.admin, repo, files)).toBe(0);

    await m.sql`
      insert into images (uploader_id, storage, storage_key, format, source_repo, source_video, source_time)
      values (${ids.ann}, 'local', 'frame-1.png', 'png', ${repo}, 'mirpur/a.mp4', 12.5),
             (${ids.ann}, 'local', 'frame-2.png', 'png', ${repo}, 'mirpur/a.mp4', 40),
             (${ids.bob}, 'local', 'frame-3.png', 'png', ${repo}, 'mirpur/a.mp4', 3)`;
    const all = await m.videos.listVideos();
    const byPath = (path: string) => all.find((v) => v.path === path)!;
    expect(byPath("mirpur/a.mp4")).toMatchObject({ frames: 3, size_bytes: 3_000_000_000, folder: "mirpur", name: "a.mp4" });
    expect((await m.videos.myFrameCounts(ids.ann)).get(byPath("mirpur/a.mp4").id)).toBe(2);

    // A folder switch reaches only that folder's own videos, not its subfolders or the top level.
    const activePaths = async () => (await m.videos.listVideos({ activeOnly: true })).map((v) => v.path);
    await m.videos.setFolderActive(ids.admin, repo, "mirpur", false);
    expect(await activePaths()).toEqual(["mirpur/night/c.mp4", "top.mp4"]);
    await m.videos.setFolderActive(ids.admin, repo, "", false);
    expect(await activePaths()).toEqual(["mirpur/night/c.mp4"]);
    await m.videos.setVideoActive(ids.admin, byPath("mirpur/b.mp4").id, true);
    expect(await activePaths()).toEqual(["mirpur/b.mp4", "mirpur/night/c.mp4"]);

    // Removing a video from the library leaves its frames alone.
    await m.videos.deleteVideo(ids.admin, byPath("mirpur/a.mp4").id);
    const [frames] = await m.sql<{ n: number }[]>`select count(*)::int as n from images where source_video = 'mirpur/a.mp4'`;
    expect(frames.n).toBe(3);
  });
  it("writes and checks true/false and description questions, as their subtypes say", async () => {
    // The type is set per subtype.
    const [s11] = await m.sql<{ category_id: number; verifiability: string }[]>`select category_id, verifiability from subtypes where id = ${subtype["1.1"]}`;
    const base = { category_id: s11.category_id, keywords: "", regional: false, sort: 1, active: true };
    expect((await m.taxonomy.saveSubtype({ ...base, id: subtype["1.1"], code: "1.1", name: "TF", verifiability: s11.verifiability, question_type: "essay" })).ok).toBe(false);
    expect(await m.taxonomy.saveSubtype({ ...base, id: subtype["1.1"], code: "1.1", name: "TF", verifiability: "C", question_type: "true_false" })).toEqual({ ok: true });
    await m.sql`update subtypes set question_type = 'description' where id = ${subtype["1.4"]}`;
    // Questions already written keep their type.
    const [old] = await m.sql<{ question_type: string }[]>`select question_type from questions where id = ${question.ann1}`;
    expect(old.question_type).toBe("mcq");

    const created = await m.sprints.createSprint(ids.admin, "Types", 100);
    const typesSprint = created.id!;
    for (const [who, code] of [["ann", "1.1"], ["bob", "1.4"]] as const) {
      const [st] = await m.sql<{ category_id: number }[]>`select category_id from subtypes where id = ${subtype[code]}`;
      expect(await m.sprints.addAssignment(ids.admin, typesSprint, { annotatorId: ids[who], categoryId: st.category_id, subtypeId: subtype[code], target: 1 })).toEqual({ ok: true });
    }
    expect(await m.sprints.startWriting(ids.admin, typesSprint)).toEqual({ ok: true });

    const [annTopic] = (await m.questions.myTopics(ids.ann)).topics;
    expect(annTopic.subtypes[0].question_type).toBe("true_false");
    const tf = { subtypeId: subtype["1.1"], imageId: ids.ann_image, prompt: "The light is red.", options: ["whatever"], correctIndex: 2 };
    expect((await m.questions.createQuestion(ids.ann, annTopic.id, tf)).ok).toBe(false);
    const tfMade = await m.questions.createQuestion(ids.ann, annTopic.id, { ...tf, correctIndex: 1 });
    expect(tfMade.ok).toBe(true);
    const [tfRow] = await m.sql<{ question_type: string; options: unknown; correct_option: string }[]>`
      select question_type, options, correct_option from questions where id = ${tfMade.id!}`;
    expect(tfRow).toEqual({ question_type: "true_false", options: [{ id: "a", text: "True" }, { id: "b", text: "False" }], correct_option: "b" });

    const [bobTopic] = (await m.questions.myTopics(ids.bob)).topics;
    const answer = "The traffic police officer has stopped it";
    const desc = { subtypeId: subtype["1.4"], imageId: ids.bob_image, prompt: "Why has the left lane stopped?", options: ["  "], correctIndex: 0 };
    expect((await m.questions.createQuestion(ids.bob, bobTopic.id, desc)).ok).toBe(false);
    const descMade = await m.questions.createQuestion(ids.bob, bobTopic.id, { ...desc, options: [answer] });
    expect(descMade.ok).toBe(true);

    expect(await m.sprints.setSprintTeam(ids.admin, typesSprint, [ids.ann, ids.bob, ids.cat])).toEqual({ ok: true });
    expect((await m.sprints.drawSprintCheckers(ids.admin, typesSprint)).ok).toBe(true);
    expect(await m.sprints.startVerification(ids.admin, typesSprint)).toEqual({ ok: true });

    // True/false: options always in order, checked like any multiple choice.
    const tfChecks = await m.sql<{ id: string; checker_id: string; option_order: string[] }[]>`
      select id, checker_id, option_order from checks where question_id = ${tfMade.id!}`;
    expect(tfChecks).toHaveLength(2);
    for (const c of tfChecks) {
      expect(c.option_order).toEqual(["a", "b"]);
      expect(await m.checks.submitBlind(c.checker_id, c.id, "b", "")).toMatchObject({ ok: true });
    }
    expect((await m.sql`select status from questions where id = ${tfMade.id!}`)[0].status).toBe("accepted");

    // Description: the answer stays hidden until each checker has typed theirs, then they judge it.
    const descChecks = await m.sql<{ id: string; checker_id: string }[]>`
      select id, checker_id from checks where question_id = ${descMade.id!} order by created_at, id`;
    expect(descChecks).toHaveLength(2);
    for (const c of descChecks) {
      const blind = await m.checks.getTask(c.checker_id, c.id);
      expect(blind?.step).toBe("blind");
      expect(JSON.stringify(blind)).not.toContain(answer);
      expect((await m.checks.submitBlind(c.checker_id, c.id, "a", "")).ok).toBe(false);
      expect((await m.checks.submitBlind(c.checker_id, c.id, "typed", " ")).ok).toBe(false);
      expect(await m.checks.submitBlind(c.checker_id, c.id, "typed", "A policeman is holding it")).toMatchObject({ ok: true, task: { code: blind!.code } });
      const judging = await m.checks.getTask(c.checker_id, c.id);
      expect(judging?.step).toBe("judgment");
      expect(JSON.stringify(judging)).toContain(answer);
      expect((await m.checks.submitJudgment(c.checker_id, c.id, "same", "", null)).ok).toBe(false); // not a C judgment
      expect(await m.checks.submitJudgment(c.checker_id, c.id, "agree", "", null)).toMatchObject({ ok: true });
    }
    expect((await m.sql`select status, resolution from questions where id = ${descMade.id!}`)[0]).toEqual({ status: "accepted", resolution: "agreed" });

    // The admin types their own blind answer on a description question.
    expect((await m.questions.recordAdminAnswer(ids.admin, descMade.id!, "a")).ok).toBe(false);
    expect(await m.questions.recordAdminAnswer(ids.admin, descMade.id!, "typed", "Police")).toEqual({ ok: true });
    expect((await m.stats.questionDetail(descMade.id!))?.admin_note_answer).toBe("Police");

    // Models are only asked about questions with options.
    expect(await m.sprints.drawModelSample(ids.admin, typesSprint)).toEqual({ ok: true, size: 1 });
    const records = await m.exporter.exportRecords({ sprintId: typesSprint });
    const byId = Object.fromEntries(records.map((r) => [r.id, r]));
    expect(byId[descMade.id!]).toMatchObject({ type: "description", options: [], answer });
    expect(byId[tfMade.id!]).toMatchObject({ type: "true_false", options: ["True", "False"], answer: "False" });
  });
  it("pauses and resumes a sprint, with only one being written at a time", async () => {
    const sprintNamed = async (name: string) => (await m.sql<{ id: number }[]>`select id from sprints where name = ${name}`)[0].id;
    const types = await sprintNamed("Types");
    // Only a writing or verifying sprint pauses; only a paused one resumes.
    expect((await m.sprints.pauseSprint(ids.admin, await sprintNamed("Second"))).ok).toBe(false);
    expect((await m.sprints.resumeSprint(ids.admin, types)).ok).toBe(false);

    expect(await m.sprints.pauseSprint(ids.admin, types)).toEqual({ ok: true });
    expect(await m.sprints.getSprint(types)).toMatchObject({ status: "paused", paused_from: "verifying" });
    expect((await m.sprints.pauseSprint(ids.admin, types)).ok).toBe(false);
    expect((await m.questions.myTopics(ids.ann)).sprint).toBeNull();

    const next = (await m.sprints.createSprint(ids.admin, "Next", 10)).id!;
    const [s11] = await m.sql<{ category_id: number }[]>`select category_id from subtypes where id = ${subtype["1.1"]}`;
    expect(await m.sprints.addAssignment(ids.admin, next, { annotatorId: ids.ann, categoryId: s11.category_id, subtypeId: subtype["1.1"], target: 1 })).toEqual({ ok: true });
    expect(await m.sprints.startWriting(ids.admin, next)).toEqual({ ok: true });
    expect((await m.sprints.writingSprint())?.id).toBe(next);
    expect((await m.questions.myTopics(ids.ann)).sprint?.id).toBe(next);
    // A sprint in verification can be resumed next to it, and doesn't hide its topics.
    expect(await m.sprints.resumeSprint(ids.admin, types)).toEqual({ ok: true });
    expect((await m.questions.myTopics(ids.ann)).sprint?.id).toBe(next);

    // Writing stops while a sprint is paused.
    const [topic] = (await m.questions.myTopics(ids.ann)).topics;
    const tf = { subtypeId: subtype["1.1"], imageId: ids.ann_image, prompt: "The bus is turning left.", options: [], correctIndex: 0 };
    const made = await m.questions.createQuestion(ids.ann, topic.id, tf);
    expect(made.ok).toBe(true);
    expect(await m.sprints.pauseSprint(ids.admin, next)).toEqual({ ok: true });
    expect(await m.sprints.getSprint(next)).toMatchObject({ status: "paused", paused_from: "writing" });
    expect(await m.sprints.writingSprint()).toBeNull();
    expect((await m.questions.createQuestion(ids.ann, topic.id, tf)).ok).toBe(false);
    expect((await m.questions.updateQuestion(ids.ann, made.id!, { ...tf, prompt: "Changed." })).ok).toBe(false);
    expect((await m.questions.deleteQuestion(ids.ann, made.id!)).ok).toBe(false);
    expect(m.questions.setterCanEdit("checking", "paused")).toBe(false);
    expect((await m.sprints.drawSprintCheckers(ids.admin, next)).ok).toBe(false);
    // Paused during writing, so it can't be closed (or sampled) yet.
    expect((await m.sprints.closeSprint(ids.admin, next)).ok).toBe(false);
    expect((await m.sprints.drawModelSample(ids.admin, next)).ok).toBe(false);

    // It can't come back while another sprint is being written, and nor can a third start.
    const third = (await m.sprints.createSprint(ids.admin, "Third", 10)).id!;
    expect(await m.sprints.addAssignment(ids.admin, third, { annotatorId: ids.ann, categoryId: s11.category_id, subtypeId: subtype["1.1"], target: 1 })).toEqual({ ok: true });
    expect(await m.sprints.startWriting(ids.admin, third)).toEqual({ ok: true });
    expect(await m.sprints.resumeSprint(ids.admin, next)).toEqual({ ok: false, error: expect.stringContaining("“Third” is being written") });
    await expect(m.sql`update sprints set status = 'writing', paused_from = null where id = ${next}`).rejects.toMatchObject({ code: "23505" });
    expect(await m.sprints.pauseSprint(ids.admin, third)).toEqual({ ok: true });
    expect(await m.sprints.resumeSprint(ids.admin, next)).toEqual({ ok: true });
    expect(await m.sprints.getSprint(next)).toMatchObject({ status: "writing", paused_from: null, paused_at: null });
    expect(await m.sprints.startWriting(ids.admin, await sprintNamed("Second"))).toEqual({ ok: false, error: expect.stringContaining("“Next” is still being written") });

    // Checking stops while paused too.
    expect(await m.sprints.setSprintTeam(ids.admin, next, [ids.bob, ids.cat])).toEqual({ ok: true });
    expect((await m.sprints.drawSprintCheckers(ids.admin, next)).ok).toBe(true);
    expect(await m.sprints.startVerification(ids.admin, next)).toEqual({ ok: true });
    const [check] = await m.sql<{ id: string; checker_id: string }[]>`select id, checker_id from checks where question_id = ${made.id!}`;
    expect((await m.checks.myQueue(check.checker_id)).todo).toHaveLength(1);
    expect(await m.sprints.pauseSprint(ids.admin, next)).toEqual({ ok: true });
    expect((await m.checks.myQueue(check.checker_id)).todo).toHaveLength(0);
    expect(await m.checks.getTask(check.checker_id, check.id)).toMatchObject({ step: "done", summary: expect.stringContaining("paused") });
    expect(await m.checks.submitBlind(check.checker_id, check.id, "a", "")).toEqual({ ok: false, error: expect.stringContaining("paused") });

    // A sprint paused during verification can be closed without resuming it.
    expect(await m.sprints.closeSprint(ids.admin, types)).toEqual({ ok: true });
    expect(await m.sprints.getSprint(types)).toMatchObject({ status: "closed", paused_from: null, paused_at: null });
    expect(await m.sprints.resumeSprint(ids.admin, next)).toEqual({ ok: true });
    expect(await m.sprints.getSprint(next)).toMatchObject({ status: "verifying", paused_from: null });
    expect(await m.checks.submitBlind(check.checker_id, check.id, "a", "")).toMatchObject({ ok: true });

    // Every pause and resume is in the audit log.
    const log = await m.sql<{ action: string; details: Record<string, unknown> }[]>`
      select action, details from audit_log where target = ${String(next)} and action in ('sprint.pause', 'sprint.resume') order by id`;
    expect(log.map((l) => [l.action, l.details.from ?? l.details.to])).toEqual([
      ["sprint.pause", "writing"],
      ["sprint.resume", "writing"],
      ["sprint.pause", "verifying"],
      ["sprint.resume", "verifying"],
    ]);
  });

  it("runs two sprints in verification together, each checker staying in the sprint they're in", async () => {
    const [st] = await m.sql<{ category_id: number }[]>`select category_id from subtypes where id = ${subtype["1.1"]}`;
    const run = async (name: string) => {
      const id = (await m.sprints.createSprint(ids.admin, name, 10)).id!;
      expect(await m.sprints.addAssignment(ids.admin, id, { annotatorId: ids.ann, categoryId: st.category_id, subtypeId: subtype["1.1"], target: 2 })).toEqual({ ok: true });
      expect(await m.sprints.startWriting(ids.admin, id)).toEqual({ ok: true });
      const [topic] = (await m.questions.myTopics(ids.ann)).topics;
      for (const n of [1, 2]) {
        const made = await m.questions.createQuestion(ids.ann, topic.id, { subtypeId: subtype["1.1"], imageId: ids.ann_image, prompt: `${name} ${n}: the bus is turning.`, options: [], correctIndex: 0 });
        expect(made.ok).toBe(true);
      }
      expect(await m.sprints.setSprintTeam(ids.admin, id, [ids.bob, ids.cat])).toEqual({ ok: true });
      expect((await m.sprints.drawSprintCheckers(ids.admin, id)).ok).toBe(true);
      expect(await m.sprints.startVerification(ids.admin, id)).toEqual({ ok: true });
      return id;
    };
    const before = (await m.checks.myQueue(ids.bob)).todo.length;
    const a = await run("Side A");
    const b = await run("Side B");
    expect((await m.sprints.getSprint(a))?.status).toBe("verifying");
    expect((await m.sprints.getSprint(b))?.status).toBe("verifying");
    expect((await m.checks.myQueue(ids.bob)).todo).toHaveLength(before + 4);

    // "Next question" stays in the later sprint until it's finished, though the earlier one has work.
    const mine = async (id: number) => (await m.sql<{ id: string }[]>`
      select c.id from checks c join questions q on q.id = c.question_id where q.sprint_id = ${id} and c.checker_id = ${ids.bob}`).map((r) => r.id);
    const [b1, b2] = await mine(b);
    expect(await m.checks.submitBlind(ids.bob, b1, "a", "")).toMatchObject({ ok: true });
    expect(await m.checks.nextTaskId(ids.bob, b1)).toBe(b2);
    expect(await m.checks.submitBlind(ids.bob, b2, "a", "")).toMatchObject({ ok: true });
    expect(await m.checks.nextTaskId(ids.bob, b2)).toBeNull();
    // The other sprint's checks are still open.
    expect(await mine(a)).toContain(await m.checks.nextTaskId(ids.bob, (await mine(a))[0]));

    const [{ id: gil }] = await m.sql<{ id: string }[]>`select id from users where username = 'gil'`;
    // Someone who only checks in one sprint, but has a topic in another live one, still writes.
    expect(await m.sprints.addSprintGrounder(ids.admin, b, gil)).toEqual({ ok: true });
    expect(await m.sprints.groundsOnly(gil)).toBe(true);
    const c = (await m.sprints.createSprint(ids.admin, "Side C", 10)).id!;
    expect(await m.sprints.addAssignment(ids.admin, c, { annotatorId: gil, categoryId: st.category_id, subtypeId: subtype["1.1"], target: 1 })).toEqual({ ok: true });
    expect(await m.sprints.startWriting(ids.admin, c)).toEqual({ ok: true });
    expect(await m.sprints.groundsOnly(gil)).toBe(false);

    for (const id of [a, b]) expect(await m.sprints.closeSprint(ids.admin, id)).toEqual({ ok: true });
    expect(await m.sprints.pauseSprint(ids.admin, c)).toEqual({ ok: true });
  });

  it("replaces an image's tags in one write: swaps within a group, drops removed ones", async () => {
    const tags = await m.sql<{ id: number; group: string }[]>`
      select t.id, g.name as group from tags t join tag_groups g on g.id = t.group_id where g.required and t.active order by t.sort`;
    const [viewA, viewB] = tags.filter((t) => t.group === "View");
    const time = tags.find((t) => t.group === "Time of day")!;
    const [image] = await m.sql<{ id: string }[]>`
      insert into images (uploader_id, storage, storage_key, format) values (${ids.ann}, 'local', 'tags.png', 'png') returning id`;
    const current = async () =>
      (await m.sql<{ tag_id: number }[]>`select tag_id from image_tags where image_id = ${image.id} order by tag_id`).map((r) => r.tag_id);

    expect(await m.questions.setImageTags(ids.ann, image.id, [viewA.id, time.id])).toEqual({ ok: true });
    expect(await current()).toEqual([viewA.id, time.id].sort((a, b) => a - b));
    // Same group again: the last one listed wins and the old one goes.
    expect(await m.questions.setImageTags(ids.ann, image.id, [viewA.id, time.id, viewB.id])).toEqual({ ok: true });
    expect(await current()).toEqual([viewB.id, time.id].sort((a, b) => a - b));
    // Dropping a required group saves, and says what's still needed.
    expect(await m.questions.setImageTags(ids.ann, image.id, [viewB.id])).toMatchObject({ ok: false, error: expect.stringContaining("Time of day") });
    expect(await current()).toEqual([viewB.id]);
    expect(await m.questions.setImageTags(ids.ann, image.id, [])).toMatchObject({ ok: false });
    expect(await current()).toEqual([]);
    // Someone else's image is refused and left alone.
    expect((await m.questions.setImageTags(ids.bob, image.id, [viewA.id])).ok).toBe(false);
    expect(await current()).toEqual([]);
  });

  it("moves questions to another sprint, where they start over unchecked", async () => {
    const target = (await m.sprints.createSprint(ids.admin, "Transfer target", 10)).id!;
    const closed = (await m.sprints.createSprint(ids.admin, "Transfer closed", 10)).id!;
    await m.sql`update sprints set status = 'closed', closed_at = now() where id = ${closed}`;
    const { transferQuestions } = m.transfer;

    // Only into a sprint being set up or written.
    expect((await transferQuestions(ids.admin, [question.bob1], closed)).ok).toBe(false);
    expect((await transferQuestions(ids.admin, [], target)).ok).toBe(false);
    // A setter who's a grounder there can't have questions there.
    expect(await m.sprints.addSprintGrounder(ids.admin, target, ids.cat)).toEqual({ ok: true });
    expect(await transferQuestions(ids.admin, [question.bob1, question.cat1], target)).toMatchObject({ ok: false, error: expect.stringContaining("CAT") });
    expect(await m.sprints.removeSprintGrounder(ids.admin, target, ids.cat)).toEqual({ ok: true });
    // Rejected questions alone can't be moved.
    expect(await m.questions.reviewQuestion(ids.admin, question.ann2, "drop", { note: "Still blurry" })).toEqual({ ok: true });
    expect((await transferQuestions(ids.admin, [question.ann2], target)).ok).toBe(false);

    const before = await m.sql<{ code: string; sprint_id: number }[]>`select code, sprint_id from questions where id = ${question.bob1}`;
    expect((await m.sql`select 1 from checks where question_id = ${question.bob1}`).length).toBeGreaterThan(0);
    expect(await transferQuestions(ids.admin, [question.bob1, question.cat1, question.ann2], target)).toEqual({ ok: true, moved: 2, newTopics: 2, skipped: 1 });

    for (const key of ["bob1", "cat1"]) {
      const [q] = await m.sql<{ sprint_id: number; status: string; resolution: string | null; topic_sprint: number }[]>`
        select q.sprint_id, q.status, q.resolution, a.sprint_id as topic_sprint
        from questions q join assignments a on a.id = q.assignment_id where q.id = ${question[key]}`;
      expect(q).toEqual({ sprint_id: target, status: "written", resolution: null, topic_sprint: target });
      expect(await m.sql`select 1 from checks where question_id = ${question[key]}`).toHaveLength(0);
      expect(await m.sql`select 1 from question_checkers where question_id = ${question[key]}`).toHaveLength(0);
      expect(await m.sql`select 1 from model_samples where question_id = ${question[key]}`).toHaveLength(0);
    }
    // Same code; the old checks are in the question's history.
    expect((await m.sql<{ code: string }[]>`select code from questions where id = ${question.bob1}`)[0].code).toBe(before[0].code);
    const history = (await m.stats.questionDetail(question.bob1))!.history.find((h) => h.action === "question.transfer")!;
    expect(history.details).toMatchObject({ from_sprint: before[0].sprint_id, to_sprint: target, old_checks: expect.arrayContaining([expect.objectContaining({ blind_choice: expect.any(String) })]) });
    // The dropped one stayed put.
    expect((await m.sql<{ sprint_id: number }[]>`select sprint_id from questions where id = ${question.ann2}`)[0].sprint_id).not.toBe(target);

    // Bob got a topic on that subtype, sized to what moved in; a second move reuses it.
    const bobTopics = (await m.sprints.sprintAssignments(target)).filter((a) => a.annotator_id === ids.bob);
    expect(bobTopics).toHaveLength(1);
    expect(bobTopics[0]).toMatchObject({ target: 1, written: 1 });
    expect(await transferQuestions(ids.admin, [question.bob2], target)).toMatchObject({ ok: true, moved: 1, newTopics: 0 });
    expect((await m.sprints.sprintAssignments(target)).find((a) => a.annotator_id === ids.bob)).toMatchObject({ written: 2 });
    // Already there.
    expect((await transferQuestions(ids.admin, [question.bob2], target)).ok).toBe(false);
  });

  it("brings unchecked questions in line with their subtype's current V/C/I", async () => {
    const [target] = await m.sql<{ id: number }[]>`select id from sprints where name = 'Transfer target'`;
    const vOf = async (key: string) => (await m.sql<{ verifiability: string }[]>`select verifiability from questions where id = ${question[key]}`)[0].verifiability;
    const [st] = await m.sql<{ verifiability: string }[]>`select verifiability from subtypes where id = ${subtype["1.4"]}`;
    expect(await vOf("bob1")).toBe(st.verifiability);

    // The subtype changes after the question was written: the question keeps the old setting until synced.
    const other = st.verifiability === "V" ? "C" : "V";
    await m.sql`update subtypes set verifiability = ${other} where id = ${subtype["1.4"]}`;
    expect(await vOf("bob1")).toBe(st.verifiability);
    expect((await m.sprints.syncWrittenVerifiability(ids.admin, sprintId)).ok).toBe(false); // past writing
    expect(await m.sprints.syncWrittenVerifiability(ids.admin, target.id)).toEqual({ ok: true, changed: 2 });
    expect(await vOf("bob1")).toBe(other);
    expect(await vOf("bob2")).toBe(other);
    const history = (await m.stats.questionDetail(question.bob1))!.history.find((h) => h.action === "question.sync_verifiability");
    expect(history?.details).toEqual({ from: st.verifiability, to: other });
    expect(await m.sprints.syncWrittenVerifiability(ids.admin, target.id)).toEqual({ ok: true, changed: 0 });

    // Migration 0017 does the same once, for every sprint still being set up or written.
    await m.sql`update subtypes set verifiability = ${st.verifiability} where id = ${subtype["1.4"]}`;
    await m.sql.unsafe(fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "0017_sync_written_verifiability.sql"), "utf8"));
    expect(await vOf("bob1")).toBe(st.verifiability);
    expect(await m.sql`select 1 from audit_log where action = 'question.sync_verifiability' and target = ${question.bob1} and details->>'by' = 'migration 0017'`).toHaveLength(1);
  });

  it("treats the admin's Accept before checking as a review: the question still goes to grounding", async () => {
    const row = async (key: string) =>
      (await m.sql<{ status: string; resolution: string | null; admin_reviewed_at: Date | null }[]>`
        select status, resolution, admin_reviewed_at from questions where id = ${question[key]}`)[0];
    expect((await row("bob1")).status).toBe("written");

    expect(await m.questions.reviewQuestion(ids.admin, question.bob1, "accept", {})).toEqual({ ok: true, reviewed: true });
    expect(await row("bob1")).toMatchObject({ status: "written", resolution: null, admin_reviewed_at: expect.any(Date) });
    const fixed = await m.questions.reviewQuestion(ids.admin, question.bob1, "fix", { prompt: "How many buses, reviewed?" });
    expect(fixed).toEqual({ ok: true, reviewed: true });
    expect((await row("bob1")).status).toBe("written");
    expect((await m.questions.adminListQuestions({ sprintId: null, status: "reviewed" })).rows.map((r) => r.id)).toContain(question.bob1);
    expect((await m.questions.adminListQuestions({ sprintId: null, status: "unreviewed" })).rows.map((r) => r.id)).not.toContain(question.bob1);

    // Migration 0018: questions accepted that way before go back to written, marked as reviewed.
    await m.sql`update questions set status = 'accepted', resolution = 'admin_accepted', admin_reviewed_at = null where id = ${question.bob2}`;
    const checkedAccepted = (await m.sql<{ id: string }[]>`
      select q.id from questions q where q.status = 'accepted' and exists (select 1 from checks c where c.question_id = q.id) limit 1`)[0];
    const migration = fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "0018_admin_review_before_grounding.sql"), "utf8");
    await m.sql.unsafe(migration.slice(migration.indexOf("with returning_q")));
    expect(await row("bob2")).toMatchObject({ status: "written", resolution: null, admin_reviewed_at: expect.any(Date) });
    expect(await m.sql`select 1 from audit_log where action = 'question.back_to_grounding' and target = ${question.bob2}`).toHaveLength(1);
    // A question accepted after real checks is left alone.
    expect((await m.sql<{ status: string }[]>`select status from questions where id = ${checkedAccepted.id}`)[0].status).toBe("accepted");
  });

  it("runs an expert sprint: open topics up to the quota, a frozen baseline, scored on models fooled", async () => {
    // Make room: only one sprint is written at a time.
    for (const live of await m.sql<{ id: number }[]>`select id from sprints where status in ('writing', 'verifying')`) {
      expect(await m.sprints.pauseSprint(ids.admin, live.id)).toEqual({ ok: true });
    }
    // A model that had answered one accepted MCQ before, correctly.
    const [model] = await m.sql<{ id: number }[]>`insert into models (name, provider) values ('Expert model', 'Test') returning id`;
    const [old] = await m.sql<{ id: string; correct_option: string; category_id: number }[]>`
      select q.id, q.correct_option, st.category_id from questions q join subtypes st on st.id = q.subtype_id
      where q.status = 'accepted' and q.question_type <> 'description' limit 1`;
    await m.sql`insert into model_answers (question_id, model_id, chosen_option, source) values (${old.id}, ${model.id}, ${old.correct_option}, 'manual')`;

    expect((await m.sprints.createSprint(ids.admin, "Bad experts", 10, { quota: 0 })).ok).toBe(false);
    const created = await m.sprints.createSprint(ids.admin, "Experts", 10, { quota: 2 });
    const sid = created.id!;
    expect(await m.sprints.getSprint(sid)).toMatchObject({ kind: "expert", expert_quota: 2, model_sample_pct: 100 });

    expect(await m.sprints.addAssignment(ids.admin, sid, { annotatorId: ids.ann, categoryId: null, subtypeId: null, target: 99 })).toEqual({ ok: true });
    expect((await m.sprints.addAssignment(ids.admin, sid, { annotatorId: ids.ann, categoryId: null, subtypeId: null, target: 1 })).ok).toBe(false);
    const [topic] = await m.sprints.sprintAssignments(sid);
    expect(topic).toMatchObject({ category_id: null, subtype_id: null, target: 2, annotator_name: "ANN" });
    expect((await m.sprints.updateAssignmentTarget(ids.admin, topic.id, 5)).ok).toBe(false);
    // A standard sprint still needs a type.
    expect((await m.sprints.addAssignment(ids.admin, (await m.sprints.createSprint(ids.admin, "Std", 10)).id!, { annotatorId: ids.ann, categoryId: null, subtypeId: null, target: 1 })).ok).toBe(false);

    expect(await m.sprints.startWriting(ids.admin, sid)).toEqual({ ok: true });
    const baseline = await m.sql`select model_id, category_id, answered, correct from expert_baselines where sprint_id = ${sid} and model_id = ${model.id}`;
    expect(baseline).toEqual([{ model_id: model.id, category_id: old.category_id, answered: 1, correct: 1 }]);

    // Any subtype but descriptions and the system one, across types.
    const { topics } = await m.questions.myTopics(ids.ann);
    expect(topics).toHaveLength(1);
    const allowed = topics[0].subtypes;
    expect(allowed.every((s) => s.question_type !== "description")).toBe(true);
    const [described] = await m.sql<{ id: number }[]>`select id from subtypes where question_type = 'description' and active limit 1`;
    const [system] = await m.sql<{ id: number }[]>`select id from subtypes where system limit 1`;
    const picks = await m.sql<{ id: number; category_id: number }[]>`
      select distinct on (category_id) id, category_id from subtypes
      where active and not system and question_type = 'mcq' order by category_id, sort limit 2`;
    expect(picks).toHaveLength(2);
    expect(allowed.map((s) => s.id)).toEqual(expect.arrayContaining(picks.map((p) => p.id)));

    const input = (subtypeId: number, n: number) => ({
      subtypeId, imageId: ids.ann_image, prompt: `Expert question ${n}`, options: ["Left", "Right", "Neither"], correctIndex: 2,
    });
    expect((await m.questions.createQuestion(ids.ann, topics[0].id, input(described.id, 0))).ok).toBe(false);
    expect((await m.questions.createQuestion(ids.ann, topics[0].id, input(system.id, 0))).ok).toBe(false);
    const first = await m.questions.createQuestion(ids.ann, topics[0].id, input(picks[0].id, 1));
    const second = await m.questions.createQuestion(ids.ann, topics[0].id, input(picks[1].id, 2));
    expect([first.ok, second.ok]).toEqual([true, true]);
    const third = await m.questions.createQuestion(ids.ann, topics[0].id, input(picks[0].id, 3));
    expect(third).toMatchObject({ ok: false, error: expect.stringContaining("all 2") });
    // Editing moves a question to any other open subtype.
    expect((await m.questions.updateQuestion(ids.ann, first.id!, input(picks[1].id, 1))).ok).toBe(true);
    expect((await m.questions.updateQuestion(ids.ann, first.id!, input(described.id, 1))).ok).toBe(false);
    // Someone who isn't an expert here has nothing to write on.
    expect((await m.questions.createQuestion(ids.bob, topics[0].id, input(picks[0].id, 4))).ok).toBe(false);

    // Accepted, and the model fooled on both: each is worth 10 × its smoothed accuracy on the type.
    await m.sql`update questions set status = 'accepted' where id in ${m.sql([first.id!, second.id!])}`;
    for (const q of [first.id!, second.id!]) {
      await m.sql`insert into model_answers (question_id, model_id, chosen_option, source) values (${q}, ${model.id}, 'a', 'manual')`;
    }
    const { standingsParts, standingsFrom } = await import("../src/server/pages");
    const parts = standingsParts();
    const rows = Object.fromEntries(
      await Promise.all(Object.entries(parts).map(async ([k, part]) => [k, await m.sql`${part}`] as const)),
    );
    const facts = standingsFrom(rows as Parameters<typeof standingsFrom>[0]);
    expect(facts.sprints.find((x) => x.id === sid)?.kind).toBe("expert");
    expect(facts.expert.filter((a) => a.sprint_id === sid && a.model_id === model.id)).toHaveLength(2);
    const { buildBoard } = await import("../src/app/standings/board");
    const board = buildBoard(facts, sid)!;
    const ann = board.players.find((p) => p.id === ids.ann)!;
    expect(ann.entries[0].result.expert).toMatchObject({ questions: 2, fooled: 2 });
    expect(ann.score).toBeGreaterThan(0);
  });

  it("records an R2 upload only once the image and its thumbnail are there, in the uploader's own folder", async () => {
    for (const [name, value] of Object.entries({
      R2_ACCOUNT_ID: "acct", R2_BUCKET: "bucket", R2_ACCESS_KEY_ID: "r", R2_SECRET_ACCESS_KEY: "r",
      R2_UPLOAD_ACCESS_KEY_ID: "w", R2_UPLOAD_SECRET_ACCESS_KEY: "w",
    })) vi.stubEnv(name, value);
    // What "R2" holds, by key; HEADs read it, DELETEs empty it.
    const objects = new Map<string, { type: string; bytes: number }>();
    const deleted: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const key = decodeURIComponent(new URL(url).pathname.replace(/^\/bucket\//, ""));
      if (init?.method === "DELETE") {
        deleted.push(key);
        objects.delete(key);
        return new Response(null, { status: 204 });
      }
      const object = objects.get(key);
      if (!object) return new Response(null, { status: 404 });
      return new Response(null, { headers: { "content-type": object.type, "content-length": String(object.bytes), etag: '"abc123"' } });
    });
    try {
      const storage = await import("../src/server/storage");
      const ticket = storage.uploadTicket(ids.ann);
      if (ticket.mode !== "r2") throw new Error("expected an R2 ticket");
      expect(ticket.key).toMatch(new RegExp(`^images/${ids.ann}/[0-9a-f-]{36}$`));

      // Nothing uploaded yet, or only the image: refused.
      await expect(storage.registerR2Upload(ids.ann, { key: ticket.key })).rejects.toThrow(/didn't reach storage/);
      objects.set(ticket.key, { type: "image/webp", bytes: 200_000 });
      await expect(storage.registerR2Upload(ids.ann, { key: ticket.key })).rejects.toThrow(/preview didn't reach/);

      // Someone else's key: refused, even with both files there.
      objects.set(ticket.key, { type: "image/webp", bytes: 200_000 });
      objects.set(`${ticket.key}-thumb`, { type: "image/webp", bytes: 9_000 });
      await expect(storage.registerR2Upload(ids.bob, { key: ticket.key })).rejects.toThrow(/doesn't belong to you/);

      // Not an image: refused and removed.
      objects.set(ticket.key, { type: "text/html", bytes: 100 });
      await expect(storage.registerR2Upload(ids.ann, { key: ticket.key })).rejects.toThrow(/JPG, PNG or WebP/);
      expect(deleted).toEqual(expect.arrayContaining([ticket.key, `${ticket.key}-thumb`]));

      // Both there and fine: recorded, shown from R2 (the thumbnail for small widths).
      objects.set(ticket.key, { type: "image/webp", bytes: 200_000 });
      objects.set(`${ticket.key}-thumb`, { type: "image/webp", bytes: 9_000 });
      const id = await storage.registerR2Upload(ids.ann, { key: ticket.key, width: 1920, height: 1080 }, { repo: "r2/bucket", video: "a.mp4", time: 3 });
      const [row] = await m.sql`select storage, storage_key, version, format, width, height, bytes, source_video from images where id = ${id}`;
      expect(row).toMatchObject({ storage: "r2", storage_key: ticket.key, version: "abc123", format: "webp", width: 1920, height: 1080, bytes: 200_000, source_video: "a.mp4" });
      const image = { id, storage: "r2" as const, storage_key: ticket.key, version: null };
      expect(new URL(storage.imageSrc(image)).pathname).toBe(`/bucket/${ticket.key}`);
      expect(new URL(storage.imageSrc(image, 300)).pathname).toBe(`/bucket/${ticket.key}-thumb`);
      expect(new URL(storage.imageSrc(image, 900)).pathname).toBe(`/bucket/${ticket.key}`);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
