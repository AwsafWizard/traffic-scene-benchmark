/**
 * Moves the Benchmark page's snapshot between data/benchmark-results.json and the
 * database, so a deploy can have it without it ever going into the public repo:
 *
 *   npx tsx scripts/bench/snapshot.mts push [file]   store the file (default data/benchmark-results.json)
 *   npx tsx scripts/bench/snapshot.mts pull          write the stored one to data/ (runs on every build)
 *
 * DATABASE_URL comes from the environment, else from .env.local (or the file named by
 * ENV_FILE, e.g. ENV_FILE=.env.move for production). `pull` with nothing stored leaves
 * data/ as it is, so local development keeps its own file.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";

const envFile = process.env.ENV_FILE ?? ".env.local";
if (!process.env.DATABASE_URL && !process.env.VERCEL && fs.existsSync(envFile)) process.loadEnvFile(envFile);
const url = process.env.DATABASE_URL;
const [mode, arg] = process.argv.slice(2);
const FILE = path.join(process.cwd(), "data", "benchmark-results.json");
if (!url || (mode !== "push" && mode !== "pull")) {
  console.error("Usage: npx tsx scripts/bench/snapshot.mts push [file] | pull   (needs DATABASE_URL)");
  process.exit(1);
}

const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });
const digest = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);

try {
  if (mode === "push") {
    const file = arg ?? FILE;
    const data = fs.readFileSync(file, "utf8");
    const snap = JSON.parse(data) as { name: string; questions: unknown[]; models: unknown[] };
    await sql`insert into benchmark_snapshot (id, data) values (1, ${data})
              on conflict (id) do update set data = excluded.data, updated_at = now()`;
    console.log(`Stored ${snap.name}: ${snap.questions.length} questions, ${snap.models.length} models, ${(data.length / 1e6).toFixed(1)} MB, sha ${digest(data)}.`);
  } else {
    const [row] = await sql<{ data: string; updated_at: Date }[]>`select data, updated_at from benchmark_snapshot where id = 1`;
    if (!row) {
      console.log("No benchmark snapshot stored; leaving data/ as it is.");
    } else {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      fs.writeFileSync(FILE, row.data);
      console.log(`Wrote data/benchmark-results.json (stored ${row.updated_at.toISOString()}, sha ${digest(row.data)}).`);
    }
  }
} finally {
  await sql.end();
}
