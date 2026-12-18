/**
 * Copies every image still on Cloudinary into the R2 bucket, with a thumbnail
 * beside it, and points its row at the copy. Safe to stop and run again: it only
 * picks up rows still marked 'cloudinary', and a half-copied image is simply
 * copied again under the same key. Nothing is deleted from Cloudinary.
 *
 * Needs the production DATABASE_URL, the Cloudinary keys, and R2_ACCOUNT_ID,
 * R2_BUCKET and the R2 upload (read-and-write) token, e.g. in a file you don't commit:
 *
 *   npx tsx --env-file=.env.move --conditions=react-server scripts/move-images-to-r2.mts --dry-run
 *   npx tsx --env-file=.env.move --conditions=react-server scripts/move-images-to-r2.mts --limit 5
 *   npx tsx --env-file=.env.move --conditions=react-server scripts/move-images-to-r2.mts
 *
 * Downloading the originals uses Cloudinary bandwidth (about 0.75 GB for 3,600
 * images) but no transformations.
 */
import crypto from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import postgres from "postgres";
import sharp from "sharp";
import { IMAGE_PREFIX, IMAGE_TYPES, r2PutLinks } from "../src/server/r2Images";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const limitAt = args.indexOf("--limit");
const limit = limitAt >= 0 ? Number(args[limitAt + 1]) : Infinity;
const CONCURRENCY = 6;

const missing = [
  "DATABASE_URL", "CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET",
  "R2_ACCOUNT_ID", "R2_BUCKET", "R2_UPLOAD_ACCESS_KEY_ID", "R2_UPLOAD_SECRET_ACCESS_KEY",
].filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`Set ${missing.join(", ")}.`);
  process.exit(1);
}

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
});
const sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: CONCURRENCY, onnotice: () => {} });

interface Row {
  id: string;
  uploader_id: string;
  storage_key: string;
  version: string | null;
}

const rows = await sql<Row[]>`
  select id, uploader_id, storage_key, version from images where storage = 'cloudinary' order by created_at`;
const todo = rows.slice(0, Number.isFinite(limit) ? limit : undefined);
console.log(`${rows.length} images on Cloudinary; moving ${todo.length}${dryRun ? " (dry run: nothing changes)" : ""}.`);
if (dryRun || todo.length === 0) {
  await sql.end();
  process.exit(0);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The R2 key for a Cloudinary image: same uploader folder, same uuid when it has one. */
function keyFor(row: Row): string {
  const last = row.storage_key.split("/").pop() ?? "";
  return `${IMAGE_PREFIX}${row.uploader_id}/${UUID.test(last) ? last : crypto.randomUUID()}`;
}

async function put(url: string, data: Buffer, type: string): Promise<string> {
  const response = await fetch(url, { method: "PUT", body: new Uint8Array(data), headers: { "Content-Type": type } });
  if (!response.ok) throw new Error(`R2 answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
  return (response.headers.get("etag") ?? "").replace(/"/g, "");
}

async function move(row: Row): Promise<void> {
  // The original as uploaded: a signed link with no transformation.
  const source = cloudinary.url(row.storage_key, {
    type: "authenticated",
    sign_url: true,
    secure: true,
    version: row.version ?? undefined,
  });
  const response = await fetch(source);
  if (!response.ok) {
    const reason = response.headers.get("x-cld-error") ?? "";
    throw new Error(`Cloudinary answered ${response.status}${reason ? `: ${reason}` : ""}`);
  }
  const data = Buffer.from(await response.arrayBuffer());
  const meta = await sharp(data).metadata();
  const types: Record<string, string> = { webp: "image/webp", jpeg: "image/jpeg", png: "image/png" };
  const type = types[meta.format ?? ""];
  if (!type) throw new Error(`unexpected format ${meta.format}`);
  const thumb = await sharp(data).rotate().resize({ width: 400, height: 400, fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();

  const key = keyFor(row);
  const links = r2PutLinks(key);
  const [etag] = await Promise.all([put(links.url, data, type), put(links.thumbUrl, thumb, "image/webp")]);
  await sql`
    update images set storage = 'r2', storage_key = ${key}, version = ${etag || null},
      format = ${IMAGE_TYPES[type]}, bytes = ${data.length},
      width = coalesce(width, ${meta.width ?? null}), height = coalesce(height, ${meta.height ?? null})
    where id = ${row.id} and storage = 'cloudinary'`;
}

const queue = [...todo];
const failed: string[] = [];
let done = 0;
let stop = false;

async function worker() {
  while (queue.length && !stop) {
    const row = queue.shift()!;
    try {
      await move(row);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      failed.push(`${row.id} (${row.storage_key}): ${message}`);
      // A blocked or over-quota account fails every request: stop rather than hammer it.
      if (/Cloudinary answered (401|403|420|429)/.test(message) && failed.length >= 5) stop = true;
    } finally {
      if (++done % 100 === 0) console.log(`${done}/${todo.length}`);
    }
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, worker));
await sql.end();
console.log(`moved ${done - failed.length}/${todo.length}${stop ? " (stopped early: Cloudinary keeps refusing)" : ""}`);
if (failed.length) {
  console.log(failed.slice(0, 50).join("\n"));
  if (failed.length > 50) console.log(`…and ${failed.length - 50} more`);
  process.exit(1);
}
