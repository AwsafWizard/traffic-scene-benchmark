import "server-only";
import { AwsClient } from "aws4fetch";
import { bucketOf, bucketUrl, encodeKey, r2Configured, tag } from "./r2";

/**
 * Uploads from the admin's browser straight into the R2 bucket, so videos don't
 * pass through the app's server (Vercel functions take neither the size nor the
 * time). The app signs the requests with a second R2 token that may also write
 * (R2_UPLOAD_ACCESS_KEY_ID / _SECRET_ACCESS_KEY); the reading token that plays
 * videos stays read-only.
 *
 * A file goes up as an S3 multipart upload: the server starts it and signs one
 * PUT link per part, the browser sends the parts itself (a few at a time), and
 * the server finishes it with the parts' ETags. The bucket's CORS rule has to
 * allow PUT and expose the ETag header (see the README).
 */

export const UPLOAD_EXTENSIONS = ["mp4", "m4v", "mov"];
/** R2 wants every part but the last the same size, at least 5 MiB, and at most 10,000 parts. */
export const PART_SIZE = 64 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 100 * 1024 ** 3;
const PART_LINK_SECONDS = 24 * 60 * 60;

export function r2UploadConfigured(): boolean {
  return r2Configured() && Boolean(process.env.R2_UPLOAD_ACCESS_KEY_ID && process.env.R2_UPLOAD_SECRET_ACCESS_KEY);
}

let client: AwsClient | null = null;
function uploader(): AwsClient {
  if (!r2UploadConfigured()) throw new Error("Uploads aren't set up: set R2_UPLOAD_ACCESS_KEY_ID and R2_UPLOAD_SECRET_ACCESS_KEY.");
  client ??= new AwsClient({
    accessKeyId: process.env.R2_UPLOAD_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_UPLOAD_SECRET_ACCESS_KEY!,
    service: "s3",
    region: "auto",
  });
  return client;
}

function uploadError(status: number): string {
  if (status === 401 || status === 403) return "R2 refused the upload key. Check R2_UPLOAD_ACCESS_KEY_ID and R2_UPLOAD_SECRET_ACCESS_KEY, and that the token can write to this bucket.";
  if (status === 404) return "R2 can't find the bucket or that upload.";
  return `R2 answered ${status}.`;
}

// No control characters, no backslashes; "/" only between folders.
const BAD_CHARS = /[\u0000-\u001f\u007f\\]/;

/** The object key for a file put in a folder of the bucket ("" for the top level), or an error to show. */
export function uploadKey(folder: string, fileName: string): { key: string } | { error: string } {
  const parts = String(folder).split("/").map((p) => p.trim()).filter(Boolean);
  if (parts.some((p) => p === "." || p === ".." || BAD_CHARS.test(p))) return { error: "That folder name has characters a bucket can't use." };
  const name = String(fileName).split(/[/\\]/).pop()!.trim();
  if (!name || name.startsWith(".") || BAD_CHARS.test(name)) return { error: `"${name}" isn't a file name the bucket can use.` };
  const ext = name.split(".").pop()!.toLowerCase();
  if (!name.includes(".") || !UPLOAD_EXTENSIONS.includes(ext)) return { error: `${name}: only ${UPLOAD_EXTENSIONS.join(", ")} files can be uploaded.` };
  const key = [...parts, name].join("/");
  if (new TextEncoder().encode(key).length > 1024) return { error: "That folder and file name are too long." };
  return { key };
}

const objectUrl = (repo: string, key: string) => `${bucketUrl(bucketOf(repo))}/${encodeKey(key)}`;

/** The object's size, or null if there's no such object. */
export async function objectSize(repo: string, key: string): Promise<number | null> {
  const response = await uploader().fetch(objectUrl(repo, key), { method: "HEAD", cache: "no-store" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(uploadError(response.status));
  return Number(response.headers.get("content-length"));
}

export const partCount = (size: number) => Math.max(1, Math.ceil(size / PART_SIZE));

/** Starts a multipart upload and signs a PUT link for each of its parts, in order. */
export async function startUpload(repo: string, key: string, size: number): Promise<{ uploadId: string; partSize: number; urls: string[] }> {
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error("That file is empty.");
  if (size > MAX_UPLOAD_BYTES) throw new Error(`Files up to ${MAX_UPLOAD_BYTES / 1024 ** 3} GB can be uploaded.`);
  if ((await objectSize(repo, key)) !== null) throw new Error(`${key} is already in the bucket. Rename the file, or pick another folder.`);

  const type = key.toLowerCase().endsWith(".mov") ? "video/quicktime" : "video/mp4";
  const start = new URL(objectUrl(repo, key));
  start.searchParams.set("uploads", "");
  const response = await uploader().fetch(start.toString(), { method: "POST", headers: { "content-type": type }, cache: "no-store" });
  const uploadId = response.ok ? tag(await response.text(), "UploadId") : null;
  if (!uploadId) throw new Error(response.ok ? "R2 didn't start the upload." : uploadError(response.status));

  const urls: string[] = [];
  for (let n = 1; n <= partCount(size); n++) {
    const url = new URL(objectUrl(repo, key));
    url.searchParams.set("partNumber", String(n));
    url.searchParams.set("uploadId", uploadId);
    url.searchParams.set("X-Amz-Expires", String(PART_LINK_SECONDS));
    urls.push((await uploader().sign(url.toString(), { method: "PUT", aws: { signQuery: true } })).url);
  }
  return { uploadId, partSize: PART_SIZE, urls };
}

const escapeXml = (text: string) => text.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Joins the uploaded parts into the object and returns its size. ETags come back in the order of `etags`, part 1 first. */
export async function completeUpload(repo: string, key: string, uploadId: string, etags: string[]): Promise<number> {
  if (!Array.isArray(etags) || etags.length === 0 || etags.some((e) => typeof e !== "string" || !e || e.length > 200)) {
    throw new Error("The upload's parts are missing.");
  }
  const body = `<CompleteMultipartUpload>${etags
    .map((etag, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${escapeXml(etag)}</ETag></Part>`)
    .join("")}</CompleteMultipartUpload>`;
  const url = new URL(objectUrl(repo, key));
  url.searchParams.set("uploadId", String(uploadId));
  const response = await uploader().fetch(url.toString(), { method: "POST", body, headers: { "content-type": "application/xml" }, cache: "no-store" });
  // S3 can answer 200 and still put an error in the body.
  const text = await response.text();
  if (!response.ok || text.includes("<Error>")) throw new Error(tag(text, "Message") ?? uploadError(response.status));
  const size = await objectSize(repo, key);
  if (size === null) throw new Error("R2 finished the upload but can't find the file.");
  return size;
}

/** Drops an unfinished upload and the parts already sent. */
export async function abortUpload(repo: string, key: string, uploadId: string): Promise<void> {
  const url = new URL(objectUrl(repo, key));
  url.searchParams.set("uploadId", String(uploadId));
  const response = await uploader().fetch(url.toString(), { method: "DELETE", cache: "no-store" });
  if (!response.ok && response.status !== 404) throw new Error(uploadError(response.status));
}
