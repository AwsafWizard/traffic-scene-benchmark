import "server-only";
import type { Fragment } from "postgres";
import { hideRegions, regionsToHide } from "./blur";
import { imageDatasetsSql } from "./datasets";
import { sql } from "./db";
import { cleanBox, cleanReview, PLATE_QUESTIONS, type Detection, type ImageReview } from "./imageReviewRules";
import type { Option } from "./questions";
import { r2ImageData } from "./r2Images";
import { imageSrc, readLocalImage, type StoredImage } from "./storage";

/**
 * Checking what will be blurred before the images are published (see
 * db/migrations/0036_image_reviews.sql). The detector runs outside the app; its boxes come in
 * as a file, a person goes through them here, and the same file goes back out with their
 * decisions for the script that makes the blurred copies.
 */

/** One image in the review queue. */
export interface QueueRow {
  id: string;
  /** The image's own number, which never changes (see db/migrations/0037_image_numbers.sql). */
  number: number;
  /** The question sets it has a question in, by key (see datasets.ts). */
  datasets: string[];
  done: boolean;
  flagged: boolean;
  dropped: boolean;
}

/** Every image the detector has been through, by number. */
export function reviewQueueSql(): Fragment {
  return sql`
    select d.image_id as id, i.number, coalesce(s.keys, '[]'::json) as datasets,
      coalesce(r.done, false) as done, coalesce(cardinality(r.flags) > 0, false) as flagged,
      coalesce(r.verdict = 'drop', false) as dropped
    from image_detections d join images i on i.id = d.image_id left join image_reviews r on r.image_id = d.image_id
    left join (${imageDatasetsSql()}) s on s.image_id = d.image_id
    order by i.number`;
}

export type ReviewStatus = Pick<QueueRow, "done" | "flagged" | "dropped">;

/** Where each image with a review stands, by id. The rest are untouched. */
export async function reviewProgress(): Promise<Record<string, ReviewStatus>> {
  const rows = await sql<(ReviewStatus & { id: string })[]>`
    select image_id as id, done, cardinality(flags) > 0 as flagged, verdict = 'drop' as dropped from image_reviews`;
  return Object.fromEntries(rows.map(({ id, ...status }) => [id, status]));
}

export interface ReviewQuestion {
  code: string;
  status: string;
  prompt: string;
  options: string[];
  answer: string;
  /** Asks for a plate number, so blurring makes it unanswerable. */
  plate: boolean;
}

export interface ImageForReview {
  id: string;
  src: string;
  width: number;
  height: number;
  boxes: Detection[];
  review: ImageReview | null;
  /** When the review was last saved. Sent back with the next save, so it can't undo one made meanwhile. */
  savedAt: string | null;
  questions: ReviewQuestion[];
}

type ReviewRow = {
  turned_off: number[] | null;
  turned_on: number[] | null;
  added: ImageReview["added"] | null;
  flags: string[] | null;
  verdict: ImageReview["verdict"] | null;
  note: string | null;
  done: boolean | null;
};

const reviewFrom = (r: ReviewRow): ImageReview | null =>
  r.verdict === null
    ? null
    : { off: r.turned_off!, on: r.turned_on!, added: r.added!, flags: r.flags!, verdict: r.verdict, note: r.note!, done: r.done! };

/** One image with its boxes, its review so far and its questions, or null when it isn't in the queue. */
export async function imageForReview(imageId: string): Promise<ImageForReview | null> {
  const [row] = await sql<
    (Omit<StoredImage, "id"> & ReviewRow & { id: string; width: number; height: number; boxes: Detection[]; reviewed_at: Date | null; questions: QuestionJson[] })[]
  >`
    select i.id, i.storage, i.storage_key, i.version, d.width, d.height, d.boxes,
      r.turned_off, r.turned_on, r.added, r.flags, r.verdict, r.note, r.done, r.reviewed_at,
      (select coalesce(json_agg(json_build_object('code', q.code, 'status', q.status, 'prompt', q.prompt, 'type', q.question_type,
                'options', q.options, 'correct', q.correct_option) order by (q.status = 'accepted') desc, q.code), '[]'::json)
       from questions q where q.image_id = i.id) as questions
    from image_detections d join images i on i.id = d.image_id left join image_reviews r on r.image_id = d.image_id
    where d.image_id = ${imageId}`;
  if (!row) return null;
  return {
    id: row.id,
    src: imageSrc(row),
    width: row.width,
    height: row.height,
    boxes: row.boxes,
    review: reviewFrom(row),
    savedAt: row.reviewed_at?.toISOString() ?? null,
    questions: row.questions.map((q) => ({
      code: q.code,
      status: q.status,
      prompt: q.prompt,
      // A description question's only "option" is the setter's own answer.
      options: q.type === "description" ? [] : q.options.map((o) => o.text),
      answer: (q.type === "description" ? q.options[0]?.text : q.options.find((o) => o.id === q.correct)?.text) ?? "",
      plate: PLATE_QUESTIONS.has(q.code),
    })),
  };
}

type QuestionJson = { code: string; status: string; prompt: string; type: string; options: Option[]; correct: string };

/** Links to these images' thumbnails, by id. */
export async function reviewThumbs(ids: string[]): Promise<Record<string, string>> {
  const rows = await sql<StoredImage[]>`
    select i.id, i.storage, i.storage_key, i.version from images i join image_detections d on d.image_id = i.id where i.id = any(${ids}::uuid[])`;
  return Object.fromEntries(rows.map((r) => [r.id, imageSrc(r, 200)]));
}

/**
 * Saves a review from the page, cleaned. Null when the image isn't in the queue.
 *
 * Several people review at once, on one account. `seen` is when the review they started from
 * was saved (null: there wasn't one). If it has been saved again since, nothing is written and
 * this returns "changed".
 */
export async function saveImageReview(
  imageId: string,
  raw: unknown,
  userId: string,
  seen: string | null,
): Promise<{ review: ImageReview; savedAt: string } | "changed" | null> {
  const [image] = await sql<{ width: number; height: number; count: number }[]>`
    select width, height, jsonb_array_length(boxes) as count from image_detections where image_id = ${imageId}`;
  if (!image) return null;
  const r = cleanReview(raw, image);
  // To the millisecond, as that's all the page's copy of the time keeps.
  const [saved] = await sql<{ reviewed_at: Date }[]>`
    insert into image_reviews (image_id, turned_off, turned_on, added, flags, verdict, note, done, reviewed_by, reviewed_at)
    values (${imageId}, ${r.off}::integer[], ${r.on}::integer[], ${sql.json(r.added)}, ${r.flags}::text[], ${r.verdict}, ${r.note}, ${r.done}, ${userId}, date_trunc('milliseconds', clock_timestamp()))
    on conflict (image_id) do update set turned_off = excluded.turned_off, turned_on = excluded.turned_on, added = excluded.added,
      flags = excluded.flags, verdict = excluded.verdict, note = excluded.note, done = excluded.done,
      reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at
    where date_trunc('milliseconds', image_reviews.reviewed_at) = ${seen}::timestamptz
    returning reviewed_at`;
  return saved ? { review: r, savedAt: saved.reviewed_at.toISOString() } : "changed";
}

/** The blurred copy of an image as its review stands now, or null when the detector hasn't been through it. */
export async function blurredImage(imageId: string): Promise<{ data: Buffer; type: string } | null> {
  const [row] = await sql<
    { storage: StoredImage["storage"]; storage_key: string; width: number; height: number; boxes: Detection[]; off: number[]; on: number[]; added: ImageReview["added"] }[]
  >`
    select i.storage, i.storage_key, d.width, d.height, d.boxes,
      coalesce(r.turned_off, '{}') as off, coalesce(r.turned_on, '{}') as on, coalesce(r.added, '[]') as added
    from image_detections d join images i on i.id = d.image_id left join image_reviews r on r.image_id = d.image_id
    where d.image_id = ${imageId}`;
  if (!row) return null;
  if (row.storage === "cloudinary") throw new Error("Blurred copies need the image in R2.");
  const original = row.storage === "r2" ? await r2ImageData(row.storage_key) : (await readLocalImage(row.storage_key)).data;
  return hideRegions(original, row, regionsToHide(row.boxes, row));
}

/** One image in the file that goes in and out. `at` is when it was reviewed. */
export interface ReviewFileImage {
  id: string;
  width: number;
  height: number;
  boxes: Detection[];
  review: (ImageReview & { at: string }) | null;
}

export type ImportResult =
  | { ok: true; images: number; reviews: number; kept: number; unknown: number }
  | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const size = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0 && (n as number) < 100_000;

/** The file's images, checked. A review points at boxes by position, so one bad box rejects the file rather than shifting the rest. */
export function parseReviewFile(raw: unknown): ReviewFileImage[] | string {
  const list = (raw as { images?: unknown } | null)?.images;
  if (!Array.isArray(list) || list.length === 0) return "That file has no images in it.";
  const seen = new Set<string>();
  const images: ReviewFileImage[] = [];
  for (const [i, entry] of list.entries()) {
    const e = (entry ?? {}) as Record<string, unknown>;
    const where = `Image ${i + 1}`;
    if (typeof e.id !== "string" || !UUID.test(e.id) || seen.has(e.id)) return `${where} has a missing, wrong or repeated id.`;
    seen.add(e.id);
    if (!size(e.width) || !size(e.height)) return `${where} has no size.`;
    if (!Array.isArray(e.boxes)) return `${where} has no list of boxes.`;
    const boxes: Detection[] = [];
    for (const b of e.boxes as Record<string, unknown>[]) {
      const box = cleanBox(b?.box, e.width, e.height, 0);
      if (!box || (b.kind !== "face" && b.kind !== "plate") || typeof b.score !== "number" || typeof b.on !== "boolean") {
        return `${where} has a box that can't be read.`;
      }
      boxes.push({ box, kind: b.kind, score: b.score, on: b.on });
    }
    let review: ReviewFileImage["review"] = null;
    if (e.review) {
      const at = new Date(String((e.review as { at?: unknown }).at));
      if (Number.isNaN(at.getTime())) return `${where} has a review with no date.`;
      review = { ...cleanReview(e.review, { width: e.width, height: e.height, count: boxes.length }), at: at.toISOString() };
    }
    images.push({ id: e.id, width: e.width, height: e.height, boxes, review });
  }
  return images;
}

/**
 * Loads boxes, and any reviews made elsewhere, from a file. Loading the same file twice
 * changes nothing the second time. An image already reviewed here keeps its boxes and its
 * review unless the file's review is newer, so an import can't undo work done on the page.
 */
export async function importReviews(raw: unknown, userId: string): Promise<ImportResult> {
  const parsed = parseReviewFile(raw);
  if (typeof parsed === "string") return { ok: false, error: parsed };
  return sql.begin(async (tx) => {
    // Saves on the page wait for the import to finish, so neither undoes the other.
    await tx`lock table image_reviews in share row exclusive mode`;
    const ids = parsed.map((p) => p.id);
    const found = await tx<{ id: string; reviewed_at: Date | null }[]>`
      select i.id, r.reviewed_at from images i left join image_reviews r on r.image_id = i.id where i.id = any(${ids}::uuid[])`;
    const reviewedAt = new Map(found.map((f) => [f.id, f.reviewed_at]));
    const known = parsed.filter((p) => reviewedAt.has(p.id));
    const load = known.filter((p) => {
      const at = reviewedAt.get(p.id);
      return !at || (p.review !== null && new Date(p.review.at) > at);
    });
    const reviews = load.flatMap((p) =>
      p.review
        ? [{ image_id: p.id, turned_off: p.review.off, turned_on: p.review.on, added: p.review.added, flags: p.review.flags,
             verdict: p.review.verdict, note: p.review.note, done: p.review.done, reviewed_at: p.review.at }]
        : [],
    );
    await tx`
      insert into image_detections (image_id, width, height, boxes)
      select image_id, width, height, boxes
      from jsonb_to_recordset(${tx.json(load.map((p) => ({ image_id: p.id, width: p.width, height: p.height, boxes: p.boxes })) as never)})
        as x (image_id uuid, width integer, height integer, boxes jsonb)
      on conflict (image_id) do update set width = excluded.width, height = excluded.height, boxes = excluded.boxes, imported_at = now()`;
    await tx`
      insert into image_reviews (image_id, turned_off, turned_on, added, flags, verdict, note, done, reviewed_by, reviewed_at)
      select image_id, turned_off, turned_on, added, flags, verdict, note, done, ${userId}::uuid, reviewed_at
      from jsonb_to_recordset(${tx.json(reviews as never)})
        as x (image_id uuid, turned_off integer[], turned_on integer[], added jsonb, flags text[], verdict text, note text, done boolean, reviewed_at timestamptz)
      on conflict (image_id) do update set turned_off = excluded.turned_off, turned_on = excluded.turned_on, added = excluded.added,
        flags = excluded.flags, verdict = excluded.verdict, note = excluded.note, done = excluded.done,
        reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at`;
    return { ok: true as const, images: load.length, reviews: reviews.length, kept: known.length - load.length, unknown: parsed.length - known.length };
  }) as Promise<ImportResult>;
}

/** Every image's boxes and review, in the shape importReviews reads. */
export async function exportReviews(): Promise<{ images: ReviewFileImage[] }> {
  const rows = await sql<(ReviewRow & { id: string; width: number; height: number; boxes: Detection[]; reviewed_at: Date | null })[]>`
    select d.image_id as id, d.width, d.height, d.boxes,
      r.turned_off, r.turned_on, r.added, r.flags, r.verdict, r.note, r.done, r.reviewed_at
    from image_detections d left join image_reviews r on r.image_id = d.image_id order by d.image_id`;
  return {
    images: rows.map((r) => {
      const review = reviewFrom(r);
      return { id: r.id, width: r.width, height: r.height, boxes: r.boxes, review: review && { ...review, at: r.reviewed_at!.toISOString() } };
    }),
  };
}
