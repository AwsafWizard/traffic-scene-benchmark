/**
 * Loads reasoning traces into question_traces from a JSON file kept outside the repo (traces
 * give the answers away, so they stay out of it):
 *
 *   { "<question code>": { "trace": "...", "source": "sheet" | "generated" }, ... }
 *
 * An entry with no source counts as 'generated', so the handoff package's traces.json
 * ({ "<code>": { "trace": "...", "doubt": "..." } }) loads as it is.
 *
 * Only fills questions that have no trace yet, so it never overwrites one the admin edited,
 * and running it twice changes nothing. Traces that are exactly UNJUSTIFIABLE, codes that
 * don't exist and empty traces are skipped and listed. Without --write it only reports what
 * it would do, in a read-only transaction. With --keep-unjustifiable, UNJUSTIFIABLE traces are
 * loaded as they are instead of skipped.
 *
 *   ENV_FILE=.env.move npx tsx scripts/import-traces.mts <traces.json> [--write] [--keep-unjustifiable]
 *
 * DATABASE_URL comes from the environment, else from ENV_FILE (default .env.local).
 */
import fs from "node:fs";
import postgres from "postgres";

const envFile = process.env.ENV_FILE ?? ".env.local";
if (!process.env.DATABASE_URL && fs.existsSync(envFile)) process.loadEnvFile(envFile);
const args = process.argv.slice(2);
const write = args.includes("--write");
// Kept as the trace text, so the site can show which questions a model couldn't justify.
const keepUnjustifiable = args.includes("--keep-unjustifiable");
const file = args.find((a) => !a.startsWith("--"));
if (!file || !process.env.DATABASE_URL) {
  console.error("Usage: ENV_FILE=… npx tsx scripts/import-traces.mts <traces.json> [--write]   (needs DATABASE_URL)");
  process.exit(1);
}

type Entry = { trace: string; source?: "sheet" | "generated" };
const input: Record<string, Entry> = JSON.parse(fs.readFileSync(file, "utf8"));
const unjustifiable: string[] = [];
const bad: string[] = [];
const wanted: { code: string; trace: string; source: string }[] = [];
for (const [code, e] of Object.entries(input)) {
  const trace = (e.trace ?? "").trim();
  const source = e.source ?? "generated";
  if (trace === "UNJUSTIFIABLE" && !keepUnjustifiable) unjustifiable.push(code);
  else if (!trace || trace.length > 2000 || !["sheet", "generated"].includes(source)) bad.push(code);
  else wanted.push({ code, trace, source });
}

const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1, onnotice: () => {} });
const host = new URL(process.env.DATABASE_URL).hostname;

const result = await sql.begin(write ? "read write" : "read only", async (tx) => {
  const codes = wanted.map((w) => w.code);
  const found = await tx<{ id: string; code: string; has: boolean }[]>`
    select q.id, q.code, exists (select 1 from question_traces t where t.question_id = q.id) as has
    from questions q where q.code = any(${codes})`;
  const byCode = new Map(found.map((f) => [f.code, f]));
  const missing = codes.filter((c) => !byCode.has(c));
  const already = found.filter((f) => f.has).map((f) => f.code);
  const toInsert = wanted.filter((w) => byCode.has(w.code) && !byCode.get(w.code)!.has);
  if (write && toInsert.length) {
    await tx`
      insert into question_traces ${tx(toInsert.map((w) => ({ question_id: byCode.get(w.code)!.id, trace: w.trace, source: w.source })))}
      on conflict (question_id) do nothing`;
  }
  return { missing, already, toInsert };
});
await sql.end();

const bySource = (s: string) => result.toInsert.filter((w) => w.source === s).length;
console.log(`Database host: ${host}`);
console.log(`${write ? "Inserted" : "Would insert"}: ${result.toInsert.length} (sheet ${bySource("sheet")}, generated ${bySource("generated")})`);
console.log(`Already had a trace (left alone): ${result.already.length}`);
if (keepUnjustifiable) console.log(`Of those, UNJUSTIFIABLE: ${result.toInsert.filter((w) => w.trace === "UNJUSTIFIABLE").length}`);
console.log(`Skipped as UNJUSTIFIABLE: ${unjustifiable.length}${unjustifiable.length ? ` — ${unjustifiable.join(", ")}` : ""}`);
if (result.missing.length) console.log(`No such question code: ${result.missing.join(", ")}`);
if (bad.length) console.log(`Empty, too long or bad source: ${bad.join(", ")}`);
if (!write) console.log("Nothing was written. Add --write to insert.");
