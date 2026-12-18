import "server-only";
import sharp from "sharp";
import { presign, r2Configured } from "./r2";

/**
 * Scene images in the R2 bucket that holds the videos, as private objects under
 * images/<uploader id>/<uuid>, each with a small copy at <key>-thumb for lists.
 *
 * Showing one takes a link our server signed with the read-only token. Links are
 * signed at the top of the hour and last two hours, so the same image gets the
 * same link all hour and the browser's cache of it keeps working.
 *
 * Browsers upload straight to R2 through PUT links signed with the upload token
 * (Vercel functions reject request bodies over 4.5 MB); the server then checks
 * what arrived before recording it. PUT links last 15 minutes, which also bounds
 * how long an uploader could replace an object after the fact.
 */

export const IMAGE_PREFIX = "images/";
export const IMAGE_TYPES: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" };
export const PUT_LINK_SECONDS = 15 * 60;
const MAX_LINK_SECONDS = 7 * 24 * 60 * 60;

export const thumbKey = (key: string) => `${key}-thumb`;

/** Whether new images can go to R2: both tokens and the bucket are set. */
export function r2ImagesConfigured(): boolean {
  return r2Configured() && Boolean(process.env.R2_UPLOAD_ACCESS_KEY_ID && process.env.R2_UPLOAD_SECRET_ACCESS_KEY);
}

const bucket = () => process.env.R2_BUCKET!;
const reader = () => ({ accessKeyId: process.env.R2_ACCESS_KEY_ID!, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY! });
const writer = () => ({
  accessKeyId: process.env.R2_UPLOAD_ACCESS_KEY_ID!,
  secretAccessKey: process.env.R2_UPLOAD_SECRET_ACCESS_KEY!,
});

/**
 * A link that shows one object, good for at least `seconds` (an hour by default;
 * at most about six days, since R2 refuses links over seven).
 */
export function r2ImageLink(key: string, seconds = 60 * 60): string {
  const hour = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
  return presign({ method: "GET", bucket: bucket(), key, ...reader(), seconds: Math.min(seconds + 3600, MAX_LINK_SECONDS), at: hour });
}

/** PUT links for an image and its thumbnail. */
export function r2PutLinks(key: string): { url: string; thumbUrl: string } {
  const put = (k: string) => presign({ method: "PUT", bucket: bucket(), key: k, ...writer(), seconds: PUT_LINK_SECONDS });
  return { url: put(key), thumbUrl: put(thumbKey(key)) };
}

/** What R2 holds at a key: its size, type and ETag, or null if nothing's there. */
export async function r2Head(key: string): Promise<{ bytes: number; type: string; etag: string } | null> {
  const url = presign({ method: "HEAD", bucket: bucket(), key, ...writer(), seconds: 60 });
  const response = await fetch(url, { method: "HEAD", cache: "no-store" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`R2 answered ${response.status} checking the upload.`);
  return {
    bytes: Number(response.headers.get("content-length")),
    type: (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase(),
    etag: (response.headers.get("etag") ?? "").replace(/"/g, ""),
  };
}

/** Removes an object; nothing there is fine. */
export async function r2Delete(key: string): Promise<void> {
  const url = presign({ method: "DELETE", bucket: bucket(), key, ...writer(), seconds: 60 });
  const response = await fetch(url, { method: "DELETE", cache: "no-store" });
  if (!response.ok && response.status !== 404) throw new Error(`R2 answered ${response.status} removing ${key}.`);
}

/** The original image's bytes. */
export async function r2ImageData(key: string): Promise<Buffer> {
  const response = await fetch(presign({ method: "GET", bucket: bucket(), key, ...reader(), seconds: 300 }), { cache: "no-store" });
  if (!response.ok) throw new Error(`Couldn't fetch the image (${response.status}).`);
  return Buffer.from(await response.arrayBuffer());
}

/**
 * The image as models get it: at most 1600 px wide, JPEG at quality 90, upright.
 * The same size and settings as the Cloudinary transform it replaces
 * (w_1600,c_limit,q_90,f_jpg).
 */
export async function forModel(data: Buffer): Promise<Buffer> {
  return sharp(data)
    .rotate()
    .resize({ width: 1600, withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 90 })
    .toBuffer();
}
