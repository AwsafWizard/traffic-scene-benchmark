/**
 * Downloads each benchmark question's image once, with the setter's marks drawn
 * in exactly as the app sends it to a model (same resize, same withMarks), to
 * <dir>/images/<question id>.jpg. Skips files already there. Needs
 * R2_ACCOUNT_ID, R2_BUCKET and the read token.
 *
 *   R2_ACCOUNT_ID=… R2_BUCKET=… R2_ACCESS_KEY_ID=… R2_SECRET_ACCESS_KEY=… \
 *   npx tsx --import ./scripts/bench/server-only.mjs scripts/bench/fetch-images.mts ../benchmark-v0.1
 */
import fs from "node:fs/promises";
import path from "node:path";
import { withMarks } from "../../src/server/markedImage";
import { forModel, r2ImageData } from "../../src/server/r2Images";
import type { Mark } from "../../src/server/marks";

interface Row {
  id: string;
  code: string;
  storage: string;
  storage_key: string;
  marks: Mark[];
}

const dir = process.argv[2];
if (!dir) throw new Error("Pass the benchmark folder.");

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
      if (q.storage !== "r2") throw new Error(`storage ${q.storage}`);
      // Same as imageBytes() in src/server/storage.ts.
      const image = await withMarks({ data: await forModel(await r2ImageData(q.storage_key)), type: "image/jpeg" }, q.marks);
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
