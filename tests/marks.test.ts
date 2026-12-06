import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { withMarks } from "@/server/markedImage";
import { MAX_MARKS, MAX_PEN_POINTS, markShapes, marksSvg, parseMarks, type Mark } from "@/server/marks";

describe("parseMarks", () => {
  it("treats missing marks as none", () => {
    expect(parseMarks(undefined)).toEqual({ ok: true, marks: [] });
    expect(parseMarks(null)).toEqual({ ok: true, marks: [] });
  });

  it("keeps boxes and pen strokes, rounded and clamped to the image", () => {
    const result = parseMarks([
      { kind: "box", color: "red", x: 0.123456, y: 0.2, w: 0.3, h: 0.1 },
      { kind: "box", color: "lime", x: 0.9, y: -0.1, w: 0.5, h: 0.3 },
      { kind: "pen", color: "cyan", points: [[0.1, 0.1], [1.2, 0.5]] },
    ]);
    expect(result).toEqual({
      ok: true,
      marks: [
        { kind: "box", color: "red", x: 0.1235, y: 0.2, w: 0.3, h: 0.1 },
        { kind: "box", color: "lime", x: 0.9, y: 0, w: 0.1, h: 0.2 },
        { kind: "pen", color: "cyan", points: [[0.1, 0.1], [1, 0.5]] },
      ],
    });
  });

  it("drops stray clicks: tiny boxes and one-point strokes", () => {
    const result = parseMarks([
      { kind: "box", color: "red", x: 0.5, y: 0.5, w: 0.001, h: 0.2 },
      { kind: "pen", color: "red", points: [[0.5, 0.5]] },
    ]);
    expect(result).toEqual({ ok: true, marks: [] });
  });

  it("rejects malformed input, unknown colours and too many marks", () => {
    expect(parseMarks("nope").ok).toBe(false);
    expect(parseMarks([{ kind: "circle", color: "red" }]).ok).toBe(false);
    expect(parseMarks([{ kind: "box", color: "purple", x: 0, y: 0, w: 0.5, h: 0.5 }]).ok).toBe(false);
    expect(parseMarks([{ kind: "box", color: "red", x: "0", y: 0, w: 0.5, h: 0.5 }]).ok).toBe(false);
    expect(parseMarks([{ kind: "pen", color: "red", points: [[0, 0], [NaN, 1]] }]).ok).toBe(false);
    const long = Array.from({ length: MAX_PEN_POINTS + 1 }, (_, i) => [i / 1000, 0.5]);
    expect(parseMarks([{ kind: "pen", color: "red", points: long }]).ok).toBe(false);
    const many = Array.from({ length: MAX_MARKS + 1 }, () => ({ kind: "box", color: "red", x: 0, y: 0, w: 0.5, h: 0.5 }));
    expect(parseMarks(many).ok).toBe(false);
  });
});

describe("markShapes", () => {
  it("scales marks to the image's pixels", () => {
    const marks: Mark[] = [
      { kind: "box", color: "red", x: 0.25, y: 0.5, w: 0.5, h: 0.25 },
      { kind: "pen", color: "yellow", points: [[0, 0], [0.5, 1]] },
    ];
    expect(markShapes(marks, 800, 400)).toEqual([
      { kind: "rect", color: "#ef4444", x: 200, y: 200, w: 400, h: 100 },
      { kind: "path", color: "#facc15", d: "M0 0 L400 400" },
    ]);
    expect(marksSvg(marks, 800, 400)).toContain('viewBox="0 0 800 400"');
  });
});

describe("withMarks", () => {
  const grey = () =>
    sharp({ create: { width: 1000, height: 500, channels: 3, background: { r: 128, g: 128, b: 128 } } }).png().toBuffer();

  it("returns the image untouched when there are no marks", async () => {
    const image = { data: await grey(), type: "image/png" };
    expect(await withMarks(image, [])).toBe(image);
  });

  it("draws the marks into the image", async () => {
    const out = await withMarks({ data: await grey(), type: "image/png" }, [
      { kind: "box", color: "red", x: 0.25, y: 0.2, w: 0.5, h: 0.6 },
    ]);
    expect(out.type).toBe("image/jpeg");
    const { data, info } = await sharp(out.data).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([1000, 500]);
    const pixel = (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3));
    // On the box's left edge: red. Inside the box and outside it: still grey.
    const [r, g, b] = pixel(250, 250);
    expect(r - g).toBeGreaterThan(80);
    expect(r - b).toBeGreaterThan(80);
    for (const [x, y] of [[500, 250], [50, 50]]) {
      for (const c of pixel(x, y)) expect(Math.abs(c - 128)).toBeLessThan(12);
    }
  });
});
