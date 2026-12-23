/**
 * The image review's data and the rules for cleaning it. Plain code with no database, so the
 * review page, the API and the tests share it.
 */

export type Box = [number, number, number, number];

/** Something the detector found. `on`: blurred unless the reviewer switches it off. */
export interface Detection {
  box: Box;
  kind: "face" | "plate";
  score: number;
  on: boolean;
}

export interface ImageReview {
  /** Positions in the image's boxes, switched away from their default. */
  off: number[];
  on: number[];
  /** Boxes the reviewer drew. Always blurred. */
  added: { box: Box }[];
  flags: string[];
  verdict: "keep" | "drop";
  note: string;
  done: boolean;
}

export const FLAGS = ["injury", "child", "begging", "offensive", "police/politics", "breaks question", "other"];
export const MAX_ADDED = 200;
export const MAX_NOTE = 1000;
/** Smaller than this, in image pixels, is a slip of the mouse. */
export const MIN_BOX = 3;

export const EMPTY_REVIEW: ImageReview = { off: [], on: [], added: [], flags: [], verdict: "keep", note: "", done: false };

/** Accepted questions that ask for a plate number: once plates are blurred nobody can answer them. */
export const PLATE_QUESTIONS = new Set([
  "04-1.5-001", "05-1.5-003", "05-1.5-009", "10-1.5-004", "10-1.5-005", "10-1.5-011", "10-1.5-015", "10-1.5-016",
]);

/** Whether box `i` will be blurred. */
export function isBlurred(boxes: Detection[], review: Pick<ImageReview, "off" | "on">, i: number): boolean {
  return (boxes[i].on || review.on.includes(i)) && !review.off.includes(i);
}

/** The review with box `i` switched the other way. */
export function toggleBox(boxes: Detection[], review: ImageReview, i: number): ImageReview {
  const blurred = isBlurred(boxes, review, i);
  const on = review.on.filter((x) => x !== i);
  const off = review.off.filter((x) => x !== i);
  if (blurred && boxes[i].on) off.push(i);
  if (!blurred && !boxes[i].on) on.push(i);
  return { ...review, on, off };
}

const object = (raw: unknown): Record<string, unknown> => (raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {});
const array = (raw: unknown): unknown[] => (Array.isArray(raw) ? raw : []);
const round = (n: number) => Math.round(n * 10) / 10;

/** A box in order and inside the image, or null when it isn't one or is smaller than `min`. */
export function cleanBox(raw: unknown, width: number, height: number, min = MIN_BOX): Box | null {
  if (!Array.isArray(raw) || raw.length !== 4 || !raw.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const within = (n: number, max: number) => Math.min(max, Math.max(0, n));
  const [x0, x1] = [within(raw[0], width), within(raw[2], width)].sort((a, b) => a - b);
  const [y0, y1] = [within(raw[1], height), within(raw[3], height)].sort((a, b) => a - b);
  return x1 - x0 >= min && y1 - y0 >= min ? [round(x0), round(y0), round(x1), round(y1)] : null;
}

/** A review from the browser or a file, with anything that doesn't fit the image dropped. */
export function cleanReview(raw: unknown, image: { width: number; height: number; count: number }): ImageReview {
  const r = object(raw);
  const positions = (v: unknown) =>
    [...new Set(array(v).filter((i): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < image.count))].sort((a, b) => a - b);
  const flags = array(r.flags);
  return {
    off: positions(r.off),
    on: positions(r.on),
    added: array(r.added)
      .slice(0, MAX_ADDED)
      .map((a) => cleanBox(object(a).box, image.width, image.height))
      .filter((box) => box !== null)
      .map((box) => ({ box })),
    flags: FLAGS.filter((f) => flags.includes(f)),
    verdict: r.verdict === "drop" ? "drop" : "keep",
    note: typeof r.note === "string" ? r.note.slice(0, MAX_NOTE) : "",
    done: r.done === true,
  };
}
