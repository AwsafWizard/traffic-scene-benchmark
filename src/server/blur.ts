import "server-only";
import sharp from "sharp";
import { isBlurred, type Box, type Detection, type ImageReview } from "./imageReviewRules";
import { signText, verifyText } from "./secrets";

/**
 * Blurred copies of the scene images: the original with every face, plate and drawn box from
 * its review hidden (see imageReviews.ts). They're made when asked for (blurredImage there), so they
 * always follow the latest review, and the originals are only ever read.
 *
 * Exports link to them with signed links, like the originals' (see r2ImageLink): whoever has
 * the link can open that one image until it runs out.
 */

interface Region {
  box: Box;
  /** How far past the box to go: detectors draw tightly round a face or plate. */
  pad: number;
  round: boolean;
}

/** What to hide: the boxes the review leaves on, and the ones it adds, exactly as drawn. */
export function regionsToHide(boxes: Detection[], review: Pick<ImageReview, "off" | "on" | "added">): Region[] {
  return [
    ...boxes
      .filter((_, i) => isBlurred(boxes, review, i))
      .map((b) => (b.kind === "face" ? { box: b.box, pad: 1.3, round: true } : { box: b.box, pad: 1.2, round: false })),
    ...review.added.map((a) => ({ box: a.box, pad: 1, round: false })),
  ];
}

/** Blocks across a region's short side. Few enough that no plate or face can be worked back out. */
const BLOCKS = 3;

/**
 * Hides one region of raw pixels in place: averages it down to a few blocks, then smooths
 * those back up. The averages are all that's left, unlike a plain blur, which can be undone.
 */
export function hideRegion(pixels: Buffer, width: number, height: number, channels: number, { box, pad, round }: Region) {
  const [cx, cy] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const [bw, bh] = [Math.max(6, (box[2] - box[0]) * pad), Math.max(6, (box[3] - box[1]) * pad)];
  const x0 = Math.max(0, Math.floor(cx - bw / 2));
  const y0 = Math.max(0, Math.floor(cy - bh / 2));
  const w = Math.min(width, Math.floor(cx + bw / 2) + 1) - x0;
  const h = Math.min(height, Math.floor(cy + bh / 2) + 1) - y0;
  if (w <= 0 || h <= 0) return;

  const block = Math.max(1, Math.min(w, h) / BLOCKS);
  const [nx, ny] = [Math.max(1, Math.round(w / block)), Math.max(1, Math.round(h / block))];
  const sums = new Float64Array(nx * ny * channels);
  const counts = new Float64Array(nx * ny);
  for (let y = 0; y < h; y++) {
    const by = Math.floor((y * ny) / h);
    for (let x = 0; x < w; x++) {
      const b = by * nx + Math.floor((x * nx) / w);
      const p = ((y0 + y) * width + x0 + x) * channels;
      for (let c = 0; c < channels; c++) sums[b * channels + c] += pixels[p + c];
      counts[b]++;
    }
  }

  // Between block centres, a straight blend; past the outer ones, the outer block.
  const along = (at: number, size: number, n: number) => {
    const t = Math.min(n - 1, Math.max(0, ((at + 0.5) * n) / size - 0.5));
    const i = Math.floor(t);
    return [i, Math.min(n - 1, i + 1), t - i] as const;
  };
  const mean = (x: number, y: number, c: number) => sums[(y * nx + x) * channels + c] / counts[y * nx + x];
  for (let y = 0; y < h; y++) {
    const [ya, yb, fy] = along(y, h, ny);
    for (let x = 0; x < w; x++) {
      if (round && ((x + 0.5 - w / 2) / (w / 2)) ** 2 + ((y + 0.5 - h / 2) / (h / 2)) ** 2 > 1) continue;
      const [xa, xb, fx] = along(x, w, nx);
      const p = ((y0 + y) * width + x0 + x) * channels;
      for (let c = 0; c < channels; c++) {
        const top = mean(xa, ya, c) * (1 - fx) + mean(xb, ya, c) * fx;
        const bottom = mean(xa, yb, c) * (1 - fx) + mean(xb, yb, c) * fx;
        pixels[p + c] = Math.round(top * (1 - fy) + bottom * fy);
      }
    }
  }
}

/** The image with those regions hidden, the same size and format, without the camera's metadata. */
export async function hideRegions(data: Buffer, size: { width: number; height: number }, regions: Region[]): Promise<{ data: Buffer; type: string }> {
  const { format } = await sharp(data).metadata();
  // Upright, as browsers and the detector see it.
  const { data: pixels, info } = await sharp(data).rotate().toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  // Boxes measured on another size of the image would land in the wrong places.
  if (info.width !== size.width || info.height !== size.height) {
    throw new Error(`The boxes were measured at ${size.width}×${size.height}, but the image is ${info.width}×${info.height}.`);
  }
  for (const region of regions) hideRegion(pixels, info.width, info.height, info.channels, region);
  const out = sharp(pixels, { raw: { width: info.width, height: info.height, channels: info.channels } });
  if (format === "webp") return { data: await out.webp({ quality: 95 }).toBuffer(), type: "image/webp" };
  if (format === "png") return { data: await out.png().toBuffer(), type: "image/png" };
  return { data: await out.jpeg({ quality: 95 }).toBuffer(), type: "image/jpeg" };
}

const HOUR = 3_600;
const signed = (imageId: string, until: number) => `${imageId} ${until}`;

/** A link to an image's blurred copy, good for at least `seconds`. The same all hour, so browsers can reuse it. */
export function blurredLink(origin: string, imageId: string, seconds: number, now = Date.now()): string {
  const until = (Math.floor(now / 1000 / HOUR) + 1) * HOUR + seconds;
  return `${origin}/api/blurred/${imageId}?until=${until}&sig=${signText("blurred-image", signed(imageId, until))}`;
}

/** Whether a link's parameters are ones we signed for this image, and still good. */
export function blurredLinkAllows(imageId: string, params: URLSearchParams, now = Date.now()): boolean {
  const until = Number(params.get("until"));
  return Number.isInteger(until) && until * 1000 > now && verifyText("blurred-image", signed(imageId, until), params.get("sig") ?? "");
}
