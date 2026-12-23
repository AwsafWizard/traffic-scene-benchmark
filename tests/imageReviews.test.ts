/**
 * The image review: cleaning what comes in, and loading, saving and exporting it against a
 * real Postgres (its own throwaway database; skipped when none is reachable, like workflow.test.ts).
 */
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanBox, cleanReview, EMPTY_REVIEW, isBlurred, toggleBox, type Detection } from "../src/server/imageReviewRules";

const face = (on: boolean): Detection => ({ box: [10, 10, 50, 60], kind: "face", score: 0.5, on });
const image = { width: 100, height: 80, count: 2 };

describe("review rules", () => {
  it("switches a box both ways, whatever its default", () => {
    const boxes = [face(true), face(false)];
    const once = [0, 1].reduce((r, i) => toggleBox(boxes, r, i), EMPTY_REVIEW);
    expect(once).toMatchObject({ off: [0], on: [1] });
    expect([0, 1].map((i) => isBlurred(boxes, once, i))).toEqual([false, true]);
    expect([0, 1].reduce((r, i) => toggleBox(boxes, r, i), once)).toEqual(EMPTY_REVIEW);
  });

  it("keeps boxes inside the image and drops slips", () => {
    expect(cleanBox([50, 70, -5, 200], 100, 80)).toEqual([0, 70, 50, 80]);
    expect(cleanBox([10, 10, 12, 40], 100, 80)).toBeNull();
    expect(cleanBox([10, 10, NaN, 40], 100, 80)).toBeNull();
    expect(cleanBox(["1", 2, 3, 4], 100, 80)).toBeNull();
  });

  it("drops anything that doesn't fit the image", () => {
    const r = cleanReview(
      { off: [1, 1, 2, -1, "0"], on: null, added: [{ box: [0, 0, 20, 20] }, {}, null], flags: ["child", "made up"], verdict: "x", note: 5, done: "yes" },
      image,
    );
    expect(r).toEqual({ off: [1], on: [], added: [{ box: [0, 0, 20, 20] }], flags: ["child"], verdict: "keep", note: "", done: false });
    expect(cleanReview(null, image)).toEqual(EMPTY_REVIEW);
  });
});

const ADMIN_URL = process.env.TEST_ADMIN_DATABASE_URL ?? "postgres://postgres:postgres@localhost:54329/postgres";
const TEST_DB = "dhakavqa_image_reviews_test";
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

describe.skipIf(!reachable)("reviews in the database", () => {
  let sql: typeof import("../src/server/db").sql;
  let m: typeof import("../src/server/imageReviews");
  let admin: string;
  const ids: string[] = [];
  const entry = (id: string, review: object | null = null, boxes = [face(true), face(false)]) => ({ id, width: 100, height: 80, boxes, review });
  const stored = async (id: string) => (await m.exportReviews()).images.find((i) => i.id === id);

  beforeAll(async () => {
    const root = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
    await root.unsafe(`drop database if exists ${TEST_DB} with (force)`);
    await root.unsafe(`create database ${TEST_DB}`);
    await root.end();
    const setup = postgres(TEST_URL, { max: 1, onnotice: () => {} });
    const dir = path.join(__dirname, "..", "db", "migrations");
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) await setup.unsafe(fs.readFileSync(path.join(dir, file), "utf8"));
    await setup.end();

    process.env.DATABASE_URL = TEST_URL;
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    sql = (await import("../src/server/db")).sql;
    m = await import("../src/server/imageReviews");
    [{ id: admin }] = await sql<{ id: string }[]>`
      insert into users (username, display_name, role, password_hash) values ('admin', 'Admin', 'admin', 'x') returning id`;
    for (const n of [1, 2, 3]) {
      const [row] = await sql<{ id: string }[]>`
        insert into images (uploader_id, storage, storage_key) values (${admin}, 'local', ${`${n}.png`}) returning id`;
      ids.push(row.id);
    }
  });

  afterAll(async () => {
    await sql?.end();
  });

  it("loads boxes and reviews, and the same file again changes nothing", async () => {
    const review = { off: [0], on: [1], added: [{ box: [1, 2, 30, 40] }], flags: ["child"], verdict: "drop", note: "a note", done: true, at: "2026-12-23T07:00:00+06:00" };
    const file = { images: [entry(ids[0], review), entry(ids[1]), entry("00000000-0000-4000-8000-000000000000")] };
    expect(await m.importReviews(file, admin)).toEqual({ ok: true, images: 2, reviews: 1, kept: 0, unknown: 1 });
    expect(await stored(ids[0])).toEqual(entry(ids[0], { ...review, at: "2026-12-23T01:00:00.000Z" }));
    expect(await stored(ids[1])).toEqual(entry(ids[1]));
    expect(await stored(ids[2])).toBeUndefined();
    const before = await m.exportReviews();
    expect(await m.importReviews(file, admin)).toEqual({ ok: true, images: 1, reviews: 0, kept: 1, unknown: 1 });
    expect(await m.exportReviews()).toEqual(before);
  });

  it("takes its own export back unchanged", async () => {
    const before = await m.exportReviews();
    expect((await m.importReviews(JSON.parse(JSON.stringify(before)), admin)).ok).toBe(true);
    expect(await m.exportReviews()).toEqual(before);
  });

  it("saves a review from the page, cleaned", async () => {
    const saved = await m.saveImageReview(ids[1], { off: [0, 9], added: [{ box: [90, 70, 500, 500] }], done: true }, admin, null);
    const review = { ...EMPTY_REVIEW, off: [0], added: [{ box: [90, 70, 100, 80] }], done: true };
    expect(saved).toMatchObject({ review });
    expect(await m.imageForReview(ids[1])).toMatchObject(saved as object);
    // No boxes for this one, so there's nothing to review yet.
    expect(await m.saveImageReview(ids[2], {}, admin, null)).toBeNull();
    expect(await m.imageForReview(ids[2])).toBeNull();
  });

  it("doesn't let one person's save undo another's", async () => {
    // Two people open the same image; the second to save started from a review that has gone.
    const { savedAt, review } = (await m.imageForReview(ids[1]))!;
    const first = await m.saveImageReview(ids[1], { ...review, note: "first" }, admin, savedAt);
    expect(first).toMatchObject({ review: { note: "first" } });
    expect(await m.saveImageReview(ids[1], { ...review, note: "second" }, admin, savedAt)).toBe("changed");
    // Nor when they started before there was any review.
    expect(await m.saveImageReview(ids[1], { ...review, note: "third" }, admin, null)).toBe("changed");
    expect((await m.imageForReview(ids[1]))!.review!.note).toBe("first");
    // Having seen it, they can change it. A review that came from a file works the same.
    const again = (first as { savedAt: string }).savedAt;
    expect(await m.saveImageReview(ids[1], { ...review, note: "fourth" }, admin, again)).toMatchObject({ review: { note: "fourth" } });
    const imported = (await m.imageForReview(ids[0]))!;
    expect(await m.saveImageReview(ids[0], imported.review, admin, imported.savedAt)).toMatchObject({ review: imported.review });
  });

  it("tells where each reviewed image stands", async () => {
    const queue = (await m.reviewQueueSql()) as unknown as import("../src/server/imageReviews").QueueRow[];
    const progress = await m.reviewProgress();
    expect(Object.keys(progress).sort()).toEqual([ids[0], ids[1]].sort());
    for (const q of queue) expect(progress[q.id]).toEqual({ done: q.done, flagged: q.flagged, dropped: q.dropped });
  });

  it("links to thumbnails of images in the queue only", async () => {
    expect(await m.reviewThumbs(ids)).toEqual({ [ids[0]]: `/api/local-images/${ids[0]}`, [ids[1]]: `/api/local-images/${ids[1]}` });
  });

  it("never lets an older file undo a review made here", async () => {
    const before = await stored(ids[1]);
    const older = { ...EMPTY_REVIEW, on: [1], at: "2020-01-01T00:00:00Z" };
    expect(await m.importReviews({ images: [entry(ids[1], older)] }, admin)).toMatchObject({ images: 0, kept: 1 });
    expect(await m.importReviews({ images: [entry(ids[1], null, [])] }, admin)).toMatchObject({ images: 0, kept: 1 });
    expect(await stored(ids[1])).toEqual(before);
    const newer = { ...older, at: "2100-01-01T00:00:00Z" };
    expect(await m.importReviews({ images: [entry(ids[1], newer)] }, admin)).toMatchObject({ images: 1, reviews: 1, kept: 0 });
    expect((await stored(ids[1]))!.review).toMatchObject({ off: [], on: [1], added: [] });
  });

  it("refuses a file it can't read rather than loading part of it", async () => {
    const before = await m.exportReviews();
    for (const bad of [null, {}, { images: [] }, { images: [entry("x")] }, { images: [entry(ids[2]), entry(ids[2])] },
      { images: [entry(ids[2], null, [{ ...face(true), kind: "dog" as "face" }])] }, { images: [entry(ids[2], { ...EMPTY_REVIEW })] }]) {
      expect((await m.importReviews(bad, admin)).ok).toBe(false);
    }
    expect(await m.exportReviews()).toEqual(before);
  });

  it("lists images by their own number, each with the sets it is in", async () => {
    const [subtype] = await sql<{ id: number; category_id: number }[]>`select id, category_id from subtypes limit 1`;
    const [sprint] = await sql<{ id: number }[]>`insert into sprints (name) values ('S') returning id`;
    const [assignment] = await sql<{ id: number }[]>`
      insert into assignments (sprint_id, annotator_id, category_id, subtype_id, target)
      values (${sprint.id}, ${admin}, ${subtype.category_id}, ${subtype.id}, 1) returning id`;
    const last = [...ids.slice(0, 2)].sort()[1];
    await sql`insert into questions (sprint_id, assignment_id, author_id, image_id, subtype_id, verifiability, prompt, options, correct_option, status)
      values (${sprint.id}, ${assignment.id}, ${admin}, ${last}, ${subtype.id}, 'V', 'Is there a bus?', ${sql.json([{ id: "a", text: "Yes" }, { id: "b", text: "No" }])}, 'a', 'accepted')`;
    const queue = (await m.reviewQueueSql()) as unknown as import("../src/server/imageReviews").QueueRow[];
    const other = ids.slice(0, 2).find((i) => i !== last);
    expect(queue.map((q) => [q.id, q.number])).toEqual([[ids[0], 1], [ids[1], 2]]);
    const sets = (id: string) => [...queue.find((q) => q.id === id)!.datasets].sort();
    expect([sets(last), sets(other!)]).toEqual([["accepted", "mcq"], []]);

    // On a list, and in a benchmark run, but no longer accepted.
    const { datasetsSql, datasetWhere } = await import("../src/server/datasets");
    await sql`insert into question_lists (name, description) values ('hard_1', 'The hard ones')`;
    await sql`insert into question_list_items (list, question_id) select 'hard_1', id from questions`;
    const [model] = await sql<{ id: number }[]>`insert into models (name, provider) values ('M', 'manual') returning id`;
    await sql`insert into model_answers (question_id, model_id, chosen_option, source, run) select id, ${model.id}, 'a', 'api', 'r1' from questions`;
    await sql`update questions set status = 'flagged'`;
    const listed = ((await m.reviewQueueSql()) as unknown as import("../src/server/imageReviews").QueueRow[]).find((q) => q.id === last)!;
    expect([...listed.datasets].sort()).toEqual(["full", "list:hard_1"]);
    expect(((await datasetsSql()) as unknown as import("../src/server/datasets").DatasetOption[]).map((d) => [d.key, d.questions])).toEqual([["list:hard_1", 1], ["full", 1], ["accepted", 0], ["mcq", 0], ["free_text", 0]]);
    expect(await sql`select q.code from questions q where ${datasetWhere("list:hard_1")!}`).toHaveLength(1);
    expect([datasetWhere("nope"), datasetWhere("list:'; drop"), datasetWhere("constructor")]).toEqual([null, null, null]);
    expect((await m.imageForReview(last))!.questions).toMatchObject([{ prompt: "Is there a bus?", options: ["Yes", "No"], answer: "Yes", plate: false }]);

    // The export of that list: both images, the blurred one's state, and how the benchmark went.
    const { exportRecords, modelScores, toCsv } = await import("../src/server/export");
    const { blurredLinkAllows } = await import("../src/server/blur");
    await sql`insert into models (name, provider) values ('Wrong', 'manual')`;
    await sql`insert into model_answers (question_id, model_id, chosen_option, raw_output, source, run, cost)
      select q.id, m.id, null, 'No idea', 'api', 'r1', 0.002 from questions q, models m where m.name = 'Wrong'`;
    // Asked for by hand later: the benchmark run's answer still wins.
    await sql`insert into model_answers (question_id, model_id, chosen_option, source, created_at) select id, ${model.id}, 'b', 'manual', now() + interval '1 day' from questions`;
    await sql`insert into human_baseline_answers (user_id, question_id, option_order, chosen_option, answered_at)
      select ${admin}, id, '["a","b"]', 'b', now() from questions`;
    const records = await exportRecords({ sprintId: null, dataset: "list:hard_1", origin: "https://site.test" });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      status: "flagged",
      image: { id: last, number: listed.number, original_url: `/api/local-images/${last}`, blur_reviewed: (await stored(last))!.review!.done },
      benchmark: { models: 2, right: 1, people: 1, people_right: 0 },
    });
    expect(records[0].model_answers).toMatchObject([
      { model: "M", answer: "Yes", correct: true, run: "r1" },
      { model: "Wrong", answer: null, correct: null, reply: "No idea", cost_usd: 0.002 },
    ]);
    expect(modelScores(records)).toMatchObject([{ model: "M", answered: 1, right: 1, accuracy: 1 }, { model: "Wrong", answered: 1, right: 0, accuracy: 0 }]);
    const link = new URL(records[0].image.blurred_url!);
    expect(link.origin + link.pathname).toBe(`https://site.test/api/blurred/${last}`);
    expect(blurredLinkAllows(last, link.searchParams)).toBe(true);
    expect(blurredLinkAllows(other!, link.searchParams)).toBe(false);
    const [header, line] = toCsv(records).split("\r\n");
    expect(line.split('","')).toHaveLength(header.split('","').length);
    // Accepted questions only: it's flagged now, so there are none. An unknown set is refused, not ignored.
    expect(await exportRecords({ sprintId: null, dataset: "accepted" })).toEqual([]);
    await expect(exportRecords({ sprintId: null, dataset: "nope" })).rejects.toThrow();
    const all = (await datasetsSql(["dataset", "results", "status"])) as unknown as import("../src/server/datasets").DatasetOption[];
    expect(Object.fromEntries(all.map((d) => [d.key, d.questions]))).toMatchObject({ some_wrong: 0, none_right: 0, not_dropped: 1, flagged: 1, dropped: 0, all: 1 });
    await sql`update questions set status = 'accepted'`;
    const again = (await datasetsSql(["results"])) as unknown as import("../src/server/datasets").DatasetOption[];
    expect(Object.fromEntries(again.map((d) => [d.key, d.questions]))).toMatchObject({ some_wrong: 1, half_right: 1, none_right: 0 });
  });
});
