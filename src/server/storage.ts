import "server-only";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { v2 as cloudinary } from "cloudinary";
import { preconnect } from "react-dom";
import { meSql, type Who } from "./auth";
import { sql } from "./db";
import {
  forModel,
  IMAGE_PREFIX,
  IMAGE_TYPES,
  r2Delete,
  r2Head,
  r2ImageData,
  r2ImageLink,
  r2ImagesConfigured,
  r2PutLinks,
  thumbKey,
} from "./r2Images";

/**
 * Scene images. In production they live in the R2 bucket as private objects (see
 * r2Images.ts): nothing is reachable without a link our server signed, and only
 * signed-in users with a reason to see an image are handed one. Browsers upload
 * straight to R2 through links we sign, because Vercel functions reject request
 * bodies over 4.5 MB.
 *
 * Images uploaded before the move are on Cloudinary as "authenticated" assets,
 * shown and fetched as before until scripts/move-images-to-r2.mts copies them over.
 *
 * Without R2 (local development) images go to .uploads/ instead and are served by
 * our own route, which checks the session.
 */

export interface StoredImage {
  id: string;
  storage: "cloudinary" | "r2" | "local";
  storage_key: string;
  version: string | null;
}

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_THUMB_BYTES = 1024 * 1024;

function cloudinaryConfigured(): boolean {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET,
  );
}

/** Where new images go. Disk storage is for `next dev` only: a production server would keep them to itself. */
export function storageMode(): "r2" | "local" {
  if (r2ImagesConfigured()) return "r2";
  if (process.env.VERCEL || process.env.NODE_ENV === "production") {
    throw new Error("Image storage isn't set up: set R2_ACCOUNT_ID, R2_BUCKET and both R2 tokens (see the README).");
  }
  return "local";
}

function configure() {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

export type UploadTicket =
  | { mode: "r2"; key: string; url: string; thumbUrl: string }
  | { mode: "local"; url: string };

/** What the browser needs to upload one image and its thumbnail. Each ticket names its own key. */
export function uploadTicket(userId: string): UploadTicket {
  if (storageMode() === "local") return { mode: "local", url: "/api/local-images" };
  const key = `${IMAGE_PREFIX}${userId}/${crypto.randomUUID()}`;
  return { mode: "r2", key, ...r2PutLinks(key) };
}

/** The library video a captured frame came from: its repo, its path there, and the second. Manual uploads have none. */
export interface VideoSource {
  repo: string;
  video: string;
  time: number;
}

/** Keeps only well-formed values: this comes from the browser. */
export function cleanVideoSource(raw: unknown): VideoSource | null {
  if (!raw || typeof raw !== "object") return null;
  const { repo, video, time } = raw as Record<string, unknown>;
  if (typeof repo !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  if (typeof video !== "string" || !video.trim() || video.length > 500) return null;
  if (typeof time !== "number" || !Number.isFinite(time) || time < 0) return null;
  return { repo, video, time: Math.round(time * 1000) / 1000 };
}

export interface R2Upload {
  key: string;
  width?: number;
  height?: number;
}

const KEY = /^images\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/;
const dimension = (n: unknown) => (Number.isInteger(n) && (n as number) > 0 && (n as number) < 100_000 ? (n as number) : null);

/**
 * Records an image the browser says it put in R2. The key has to sit in the
 * uploader's own folder (tickets name it), and both the image and its thumbnail
 * have to be there, as images of an allowed type and size. Anything else that
 * arrived is removed. The width and height are the browser's own word.
 */
export async function registerR2Upload(who: Who, upload: R2Upload, source: VideoSource | null = null): Promise<string> {
  const key = String(upload?.key ?? "");
  if (!KEY.test(key)) throw new Error("That upload doesn't belong to you, or your session has ended.");
  const [image, thumb] = await Promise.all([r2Head(key), r2Head(thumbKey(key))]);
  const problem = !image
    ? "The image didn't reach storage. Retry it."
    : !thumb
      ? "The image's preview didn't reach storage. Retry it."
      : !IMAGE_TYPES[image.type] || !IMAGE_TYPES[thumb.type]
        ? "Use a JPG, PNG or WebP image."
        : image.bytes > MAX_IMAGE_BYTES || thumb.bytes > MAX_THUMB_BYTES
          ? "Images must be 10 MB or smaller."
          : null;
  if (problem || !image) {
    await Promise.all([r2Delete(key), r2Delete(thumbKey(key))]).catch(() => {});
    throw new Error(problem ?? "Upload failed.");
  }
  // One statement: the session check, the key sitting in the uploader's own folder, and the insert.
  const [row] = await sql<{ id: string }[]>`
    with me as (${meSql(who)})
    insert into images (uploader_id, storage, storage_key, version, format, width, height, bytes,
                        source_repo, source_video, source_time)
    select me.id, 'r2', ${key}, ${image.etag || null}, ${IMAGE_TYPES[image.type]},
           ${dimension(upload.width)}, ${dimension(upload.height)}, ${image.bytes},
           ${source?.repo ?? null}, ${source?.video ?? null}, ${source?.time ?? null}
    from me
    where me.role = 'annotator' and starts_with(${key}, ${IMAGE_PREFIX} || me.id::text || '/')
    returning id`;
  if (!row) throw new Error("That upload doesn't belong to you, or your session has ended.");
  return row.id;
}

// Local development storage ------------------------------------------------------------

const LOCAL_DIR = path.join(process.cwd(), ".uploads");
const LOCAL_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export async function saveLocalImage(userId: string, file: File, source: VideoSource | null = null): Promise<string> {
  if (storageMode() !== "local") throw new Error("Local storage is only for development.");
  const ext = LOCAL_TYPES[file.type];
  if (!ext) throw new Error("Use a JPG, PNG or WebP image.");
  if (file.size > MAX_IMAGE_BYTES) throw new Error("Images must be 10 MB or smaller.");
  await fs.mkdir(LOCAL_DIR, { recursive: true });
  const name = `${crypto.randomUUID()}.${ext}`;
  await fs.writeFile(path.join(LOCAL_DIR, name), Buffer.from(await file.arrayBuffer()));
  const [row] = await sql<{ id: string }[]>`
    insert into images (uploader_id, storage, storage_key, format, bytes, source_repo, source_video, source_time)
    values (${userId}, 'local', ${name}, ${ext}, ${file.size},
            ${source?.repo ?? null}, ${source?.video ?? null}, ${source?.time ?? null}) returning id`;
  return row.id;
}

export async function readLocalImage(name: string): Promise<{ data: Buffer; type: string }> {
  if (!/^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(name)) throw new Error("Bad image name");
  const data = await fs.readFile(path.join(LOCAL_DIR, name));
  const ext = name.split(".").pop()!;
  return { data, type: ext === "jpg" ? "image/jpeg" : `image/${ext}` };
}

// Showing images -----------------------------------------------------------------------

/**
 * Opens connections to image storage while the page is still loading. On a slow
 * mobile network each new secure connection costs over half a second before a
 * single byte moves (about 0.6 s for images and 1 s for uploads, measured on
 * Teletalk), so the first image or upload no longer pays it. Call while rendering
 * a page that shows images; `upload` too where the setter can upload one.
 */
export function warmImageConnections({ upload = false } = {}) {
  if (r2ImagesConfigured()) {
    const r2 = `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
    preconnect(r2);
    // Uploads are cross-origin XHRs without credentials, which use their own connection pool.
    if (upload) preconnect(r2, { crossOrigin: "anonymous" });
  }
  if (cloudinaryConfigured()) preconnect("https://res.cloudinary.com");
}

/** Widths at or under this are shown from the thumbnail. */
const THUMB_WIDTH = 480;

/**
 * A URL to display an image. Only call it for someone allowed to see the image.
 * `width` is the most it's shown at; `seconds`, how long the link has to keep
 * working (an hour; exports ask for days).
 */
export function imageSrc(image: StoredImage, width?: number, seconds?: number): string {
  if (image.storage === "local") return `/api/local-images/${image.id}`;
  if (image.storage === "r2") {
    return r2ImageLink(width && width <= THUMB_WIDTH ? thumbKey(image.storage_key) : image.storage_key, seconds);
  }
  configure();
  return cloudinary.url(image.storage_key, {
    type: "authenticated",
    sign_url: true,
    secure: true,
    version: image.version ?? undefined,
    transformation: [{ quality: "auto", fetch_format: "auto", ...(width ? { width, crop: "limit" } : {}) }],
  });
}

/** The image bytes, for sending to a model API. Capped at 1600 px to keep requests small. */
export async function imageBytes(image: StoredImage): Promise<{ data: Buffer; type: string }> {
  if (image.storage === "local") return readLocalImage(image.storage_key);
  if (image.storage === "r2") return { data: await forModel(await r2ImageData(image.storage_key)), type: "image/jpeg" };
  configure();
  const url = cloudinary.url(image.storage_key, {
    type: "authenticated",
    sign_url: true,
    secure: true,
    version: image.version ?? undefined,
    transformation: [{ width: 1600, crop: "limit", quality: 90, fetch_format: "jpg" }],
  });
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Couldn't fetch the image (${response.status}).`);
  return { data: Buffer.from(await response.arrayBuffer()), type: "image/jpeg" };
}

/**
 * Who may see an image: the admin, its uploader, anyone with a check on a
 * question that uses it, and a baseliner who has been shown such a question.
 */
export async function canViewImage(user: { id: string; role: string }, imageId: string): Promise<boolean> {
  if (user.role === "admin") return true;
  const [row] = await sql`
    select 1 from images i where i.id = ${imageId} and (
      i.uploader_id = ${user.id}
      or exists (select 1 from questions q join checks c on c.question_id = q.id
                 where q.image_id = i.id and c.checker_id = ${user.id})
      or exists (select 1 from questions q join human_baseline_answers a on a.question_id = q.id
                 where q.image_id = i.id and a.user_id = ${user.id}))`;
  return Boolean(row);
}
