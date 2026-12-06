/**
 * Marks a setter draws on the scene to point at what a question is about: boxes
 * around objects and freehand pen strokes ("the rickshaw in the red box").
 *
 * They're part of the question, so everyone who answers it sees them: checkers and
 * the admin get them drawn over the image, and models get them drawn into it.
 *
 * Coordinates are fractions of the image's width and height (0 to 1), so marks
 * fit the image at any size it's shown or sent at. Pure, with no server imports:
 * the write page draws with the same geometry the server renders with.
 */

export const MARK_COLORS = {
  red: "#ef4444",
  yellow: "#facc15",
  cyan: "#22d3ee",
  lime: "#84cc16",
} as const;
export type MarkColor = keyof typeof MARK_COLORS;
export const MARK_COLOR_NAMES = Object.keys(MARK_COLORS) as MarkColor[];

export type Mark =
  | { kind: "box"; color: MarkColor; x: number; y: number; w: number; h: number }
  | { kind: "pen"; color: MarkColor; points: [number, number][] };

export const MAX_MARKS = 20;
export const MAX_PEN_POINTS = 400;
/** Smaller than this (as a fraction of the image) is a stray click, not a box. */
export const MIN_BOX = 0.01;

const round = (n: number) => Math.round(n * 10000) / 10000;
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const isNumber = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** Checks marks sent from the browser, keeping only well-formed values. */
export function parseMarks(raw: unknown): { ok: true; marks: Mark[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, marks: [] };
  if (!Array.isArray(raw)) return { ok: false, error: "The marks on the image didn't save properly. Try again." };
  if (raw.length > MAX_MARKS) return { ok: false, error: `Draw at most ${MAX_MARKS} marks on the image.` };
  const marks: Mark[] = [];
  for (const m of raw as Record<string, unknown>[]) {
    const color = m?.color;
    if (typeof color !== "string" || !(color in MARK_COLORS)) return { ok: false, error: "A mark has an unknown colour." };
    if (m.kind === "box") {
      if (![m.x, m.y, m.w, m.h].every(isNumber)) return { ok: false, error: "A box on the image is malformed." };
      const x = clamp(m.x as number);
      const y = clamp(m.y as number);
      const w = clamp((m.x as number) + (m.w as number)) - x;
      const h = clamp((m.y as number) + (m.h as number)) - y;
      if (w < MIN_BOX || h < MIN_BOX) continue;
      marks.push({ kind: "box", color: color as MarkColor, x: round(x), y: round(y), w: round(w), h: round(h) });
    } else if (m.kind === "pen") {
      const points = m.points;
      if (!Array.isArray(points) || points.length > MAX_PEN_POINTS) return { ok: false, error: "A pen stroke is too long. Draw it in shorter strokes." };
      if (!points.every((p) => Array.isArray(p) && p.length === 2 && isNumber(p[0]) && isNumber(p[1]))) {
        return { ok: false, error: "A pen stroke on the image is malformed." };
      }
      if (points.length < 2) continue;
      marks.push({ kind: "pen", color: color as MarkColor, points: points.map(([x, y]) => [round(clamp(x)), round(clamp(y))]) });
    } else {
      return { ok: false, error: "A mark on the image is malformed." };
    }
  }
  return { ok: true, marks };
}

/** Line width in pixels for an image of this size, so marks look the same at any resolution. */
export function strokeWidth(width: number, height: number): number {
  return Math.max(2, Math.round(Math.max(width, height) * 0.004));
}

export type MarkShape =
  | { kind: "rect"; color: string; x: number; y: number; w: number; h: number }
  | { kind: "path"; color: string; d: string };

/** Marks in pixels of an image of this size, ready for SVG or a canvas Path2D. */
export function markShapes(marks: Mark[], width: number, height: number): MarkShape[] {
  const px = (n: number) => Math.round(n * 10) / 10;
  return marks.map((m) =>
    m.kind === "box"
      ? { kind: "rect", color: MARK_COLORS[m.color], x: px(m.x * width), y: px(m.y * height), w: px(m.w * width), h: px(m.h * height) }
      : {
          kind: "path",
          color: MARK_COLORS[m.color],
          d: m.points.map(([x, y], i) => `${i ? "L" : "M"}${px(x * width)} ${px(y * height)}`).join(" "),
        },
  );
}

/** Path data for a shape: a rect as a closed path, so a canvas can draw both kinds the same way. */
export function shapePath(s: MarkShape): string {
  return s.kind === "path" ? s.d : `M${s.x} ${s.y} h${s.w} v${s.h} h${-s.w} Z`;
}

/** The dark outline drawn under each mark, so it stays visible on bright and dark scenes alike. */
export const HALO = { color: "#000000", opacity: 0.55, scale: 1.9 };

/** The marks as a standalone SVG the size of the image, for drawing into it on the server. */
export function marksSvg(marks: Mark[], width: number, height: number): string {
  const sw = strokeWidth(width, height);
  const body = markShapes(marks, width, height)
    .map((s) => {
      const d = shapePath(s);
      return (
        `<path d="${d}" stroke="${HALO.color}" stroke-opacity="${HALO.opacity}" stroke-width="${sw * HALO.scale}"/>` +
        `<path d="${d}" stroke="${s.color}" stroke-width="${sw}"/>`
      );
    })
    .join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<g fill="none" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`
  );
}
