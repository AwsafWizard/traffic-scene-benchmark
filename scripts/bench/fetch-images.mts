/**
 * Downloads each benchmark question's image once, with the setter's marks drawn
 * in exactly as the app sends it to a model (same resize, same withMarks), to
 * <dir>/images/<question id>.jpg. Skips files already there. Images on R2 need
 * R2_ACCOUNT_ID, R2_BUCKET and the read token; ones still on Cloudinary, its keys.
 *
 *   R2_ACCOUNT_ID=… R2_BUCKET=… R2_ACCESS_KEY_ID=… R2_SECRET_ACCESS_KEY=… \
 *   npx tsx --import ./scripts/bench/server-only.mjs scripts/bench/fetch-images.mts ../benchmark-v0.1
 */
import fs from "node:fs/promises";
import path from "node:path";
import { v2 as cloudinary } from "cloudinary";
import { withMarks } from "../../src/server/markedImage";
import { forModel, r2ImageData } from "../../src/server/r2Images";
import type { Mark } from "../../src/server/marks";

interface Row {
  id: string;
  code: string;
  storage: string;
  storage_key: string;
  version: string | null;
  marks: Mark[];
}

const dir = process.argv[2];
if (!dir) throw new Error("Pass the benchmark folder.");
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
});

const rows: Row[] = (await fs.readFile(path.join(dir, "questions.raw.jsonl"), "utf8"))
  .trim().split("\n").map((line) => JSON.parse(line));
await fs.mkdir(path.join(dir, "images"), { recursive: true });

const queue = [...rows];
const failed: string[] = [];
let done = 0;

async function worker() {
  while (queue.length) {
    const q = queue.shift()!;
    const out = path.join(dir, "images", `${q.id}.jpg`);
    try {
      if (await fs.stat(out).then(() => true, () => false)) continue;
      if (q.storage === "r2") {
        // Same as imageBytes() in src/server/storage.ts.
        const image = await withMarks({ data: await forModel(await r2ImageData(q.storage_key)), type: "image/jpeg" }, q.marks);
        await fs.writeFile(out, image.data);
        continue;
      }
      if (q.storage !== "cloudinary") throw new Error(`storage ${q.storage}`);
      // Same transform as imageBytes() in src/server/storage.ts.
      const url = cloudinary.url(q.storage_key, {
        type: "authenticated",
        sign_url: true,
        secure: true,
        version: q.version ?? undefined,
        transformation: [{ width: 1600, crop: "limit", quality: 90, fetch_format: "jpg" }],
      });
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const image = await withMarks({ data: Buffer.from(await response.arrayBuffer()), type: "image/jpeg" }, q.marks);
      await fs.writeFile(out, image.data);
    } catch (e) {
      failed.push(`${q.code}: ${e instanceof Error ? e.message : e}`);
    } finally {
      if (++done % 50 === 0) console.log(`${done}/${rows.length}`);
    }
  }
}

await Promise.all(Array.from({ length: 8 }, worker));
console.log(`done ${rows.length - failed.length}/${rows.length}`);
if (failed.length) {
  console.log(failed.join("\n"));
  process.exit(1);
}
