import type { QueueRow } from "@/server/imageReviews";

/** Which images the review page lists. Kept in the page's address, so each person can bookmark their share. */

export const SHOW = {
  todo: { label: "To review", test: (q: QueueRow) => !q.done },
  reviewed: { label: "Reviewed", test: (q: QueueRow) => q.done },
  flagged: { label: "Flagged", test: (q: QueueRow) => q.flagged },
  dropped: { label: "Dropped", test: (q: QueueRow) => q.dropped },
  all: { label: "All", test: () => true },
} satisfies Record<string, { label: string; test: (q: QueueRow) => boolean }>;
export type Show = keyof typeof SHOW;

/** `set` is a question set's key (see server/datasets.ts), or one of these two. */
export const EVERY = "";
export const NONE = "none";

export interface View {
  set: string;
  show: Show;
  /** Image numbers, both included; null for no limit. */
  from: number | null;
  to: number | null;
}

export const inSet = (q: QueueRow, set: string) => (set === EVERY ? true : set === NONE ? q.datasets.length === 0 : q.datasets.includes(set));
export const inRange = (q: QueueRow, v: Pick<View, "from" | "to">) => q.number >= (v.from ?? 1) && q.number <= (v.to ?? Infinity);
export const inView = (q: QueueRow, v: View) => SHOW[v.show].test(q) && inSet(q, v.set) && inRange(q, v);

/** A typed image number, or null when it isn't one. */
export function toNumber(text: unknown): number | null {
  const n = typeof text === "string" && /^\s*\d{1,7}\s*$/.test(text) ? Number(text) : 0;
  return n > 0 ? n : null;
}

/** The view an address asks for, and the image number to open at. */
export function readView(params: Record<string, string | string[] | undefined>): { view: View; at: number | null } {
  const show = String(params.show);
  return {
    view: {
      set: typeof params.set === "string" ? params.set : EVERY,
      show: Object.hasOwn(SHOW, show) ? (show as Show) : "todo",
      from: toNumber(params.from),
      to: toNumber(params.to),
    },
    at: toNumber(params.at),
  };
}

export function writeView(v: View, at: number | null): string {
  const params = new URLSearchParams();
  if (v.set !== EVERY) params.set("set", v.set);
  if (v.show !== "todo") params.set("show", v.show);
  if (v.from) params.set("from", String(v.from));
  if (v.to) params.set("to", String(v.to));
  if (at) params.set("at", String(at));
  return params.size > 0 ? `?${params}` : "";
}

/** The view with only what hides `q` taken off, so an image asked for by number always opens. */
export function widenFor(q: QueueRow, v: View): View {
  return {
    set: inSet(q, v.set) ? v.set : EVERY,
    show: SHOW[v.show].test(q) ? v.show : "all",
    ...(inRange(q, v) ? { from: v.from, to: v.to } : { from: null, to: null }),
  };
}

/** Where to open a list: the image with this number, or the next one after it. */
export function placeOf(list: QueueRow[], at: number | null): number {
  return Math.max(0, at ? list.findIndex((q) => q.number >= at) : 0);
}
