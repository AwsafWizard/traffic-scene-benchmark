/** Hiding faces and plates: what gets hidden, that nothing legible is left, and who can open the result. */
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { blurredLink, blurredLinkAllows, hideRegion, hideRegions, regionsToHide } from "../src/server/blur";
import type { Box, Detection } from "../src/server/imageReviewRules";

const W = 120;
const H = 80;
/** Black and white stripes one pixel wide: the finest detail there is. */
const stripes = () => Buffer.from(Array.from({ length: W * H * 3 }, (_, i) => (Math.floor(i / 3) % 2 ? 255 : 0)));
const at = (p: Buffer, x: number, y: number) => p[(y * W + x) * 3];

describe("regionsToHide", () => {
  it("takes the boxes left on and the ones drawn, exactly as drawn", () => {
    const box = (x: number): Box => [x, 0, x + 10, 10];
    const boxes: Detection[] = [
      { box: box(0), kind: "face", score: 0.9, on: true },
      { box: box(20), kind: "plate", score: 0.9, on: true },
      { box: box(40), kind: "face", score: 0.3, on: false },
      { box: box(60), kind: "face", score: 0.3, on: false },
    ];
    expect(regionsToHide(boxes, { off: [1], on: [3], added: [{ box: box(80) }] })).toEqual([
      { box: box(0), pad: 1.3, round: true },
      { box: box(60), pad: 1.3, round: true },
      { box: box(80), pad: 1, round: false },
    ]);
  });
});

describe("hideRegion", () => {
  it("leaves no detail inside the box and nothing changed outside it", () => {
    const [before, after] = [stripes(), stripes()];
    hideRegion(after, W, H, 3, { box: [30, 20, 60, 40], pad: 1, round: false });
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (x >= 30 && x <= 59 && y >= 20 && y <= 39) expect(Math.abs(at(after, x, y) - 127)).toBeLessThan(24);
        if (x < 29 || x > 61 || y < 19 || y > 41) expect(at(after, x, y)).toBe(at(before, x, y));
      }
    }
  });

  it("copes with boxes at the edge, outside, and a pixel wide", () => {
    for (const box of [[-20, -20, 5, 5], [110, 70, 200, 200], [500, 500, 600, 600], [50, 50, 50, 50]] as Box[]) {
      expect(() => hideRegion(stripes(), W, H, 3, { box, pad: 1.3, round: true })).not.toThrow();
    }
  });
});

describe("hideRegions", () => {
  it("keeps the size and format, and refuses boxes measured on another size", async () => {
    const webp = await sharp(stripes(), { raw: { width: W, height: H, channels: 3 } }).webp().toBuffer();
    const region = { box: [30, 20, 60, 40] as Box, pad: 1, round: false };
    const out = await hideRegions(webp, { width: W, height: H }, [region]);
    expect(out.type).toBe("image/webp");
    expect(await sharp(out.data).metadata()).toMatchObject({ width: W, height: H, format: "webp" });
    await expect(hideRegions(webp, { width: W * 2, height: H * 2 }, [region])).rejects.toThrow(/measured at/);
  });

  it("turns a sideways photo upright, as the boxes were measured, and drops its metadata", async () => {
    const jpeg = await sharp(stripes(), { raw: { width: W, height: H, channels: 3 } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const out = await hideRegions(jpeg, { width: H, height: W }, []);
    const meta = await sharp(out.data).metadata();
    expect(meta).toMatchObject({ width: H, height: W, format: "jpeg" });
    expect([meta.orientation, meta.exif]).toEqual([undefined, undefined]);
  });
});

describe("links to blurred images", () => {
  const [one, two] = ["a7c02c14-0000-4000-8000-000000000001", "a7c02c14-0000-4000-8000-000000000002"];
  const now = Date.UTC(2026, 11, 23, 7, 30);
  beforeAll(() => {
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  });

  it("opens only that image, only as signed, until it runs out", () => {
    const params = new URL(blurredLink("https://x.test", one, 3600, now)).searchParams;
    expect(blurredLinkAllows(one, params, now)).toBe(true);
    expect(blurredLinkAllows(one, params, now + 3_600_000)).toBe(true);
    expect(blurredLinkAllows(one, params, now + 2 * 3_600_000)).toBe(false);
    expect(blurredLinkAllows(two, params, now)).toBe(false);
    const later = new URLSearchParams(params);
    later.set("until", String(Number(params.get("until")) + 3600));
    expect(blurredLinkAllows(one, later, now)).toBe(false);
    expect(blurredLinkAllows(one, new URLSearchParams(), now)).toBe(false);
  });
});
