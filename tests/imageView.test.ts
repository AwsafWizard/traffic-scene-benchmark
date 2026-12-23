/** Which images each person sees on the review page, and finding one by its number. */
import { describe, expect, it } from "vitest";
import { inView, placeOf, readView, toNumber, widenFor, writeView, type View } from "../src/app/admin/images/view";

const image = (number: number, change = {}) => ({ id: `i${number}`, number, datasets: ["list:hard"], done: false, flagged: false, dropped: false, ...change });
const all: View = { set: "", show: "all", from: null, to: null };

describe("a share of the images", () => {
  it("includes both ends, and four shares cover everything once", () => {
    const rows = Array.from({ length: 1055 }, (_, i) => image(i + 1));
    const shares = [[1, 264], [265, 528], [529, 792], [793, 1055]].map(([from, to]) => rows.filter((q) => inView(q, { ...all, from, to })));
    expect(shares.map((s) => s.length)).toEqual([264, 264, 264, 263]);
    expect(new Set(shares.flat().map((q) => q.id)).size).toBe(1055);
  });

  it("goes into the address and comes back", () => {
    const view: View = { set: "list:hard", show: "flagged", from: 265, to: 528 };
    expect(readView(Object.fromEntries(new URLSearchParams(writeView(view, 300))))).toEqual({ view, at: 300 });
    expect(writeView({ ...all, show: "todo" }, null)).toBe("");
    expect(readView({ show: "constructor", from: "-4", to: "x", at: ["1", "2"] })).toEqual({ view: { ...all, show: "todo" }, at: null });
  });
});

describe("going to a number", () => {
  it("takes off only what hides the image", () => {
    const view: View = { set: "list:hard", show: "todo", from: 1, to: 10 };
    expect(widenFor(image(5, { done: true }), view)).toEqual({ ...view, show: "all" });
    expect(widenFor(image(11), view)).toEqual({ ...view, from: null, to: null });
    expect(widenFor(image(5, { datasets: [] }), view)).toEqual({ ...view, set: "" });
  });

  it("opens the next one when that number isn't listed, and the start when there's none after", () => {
    const list = [image(3), image(7), image(12)];
    expect([null, 1, 7, 8, 99].map((n) => placeOf(list, n))).toEqual([0, 0, 1, 2, 0]);
    expect(placeOf([], 5)).toBe(0);
  });

  it("reads only whole numbers from 1", () => {
    expect(["412", " 7 ", "0", "-3", "1.5", "abc", "", "99999999", undefined].map(toNumber)).toEqual([412, 7, null, null, null, null, null, null, null]);
  });
});
