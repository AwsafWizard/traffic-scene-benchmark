/**
 * Loads a finished benchmark run into model_answers, one row per model and question
 * (the latest answer, the one results.md and the Benchmark page count):
 *
 *   DATABASE_URL=… npx tsx scripts/bench/import-answers.mts ../benchmark-all
 *
 * The run is named after its folder. Models are matched to the catalogue by name; a
 * model not in it is added (switched off, with no connection). Everything goes in one
 * transaction, and rows already imported for the run are left alone, so running it
 * again is safe.
 */
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";

const root = process.argv[2];
if (!root || !process.env.DATABASE_URL) {
  console.error("Usage: DATABASE_URL=… npx tsx scripts/bench/import-answers.mts <benchmark folder>");
  process.exit(1);
}
const run = path.basename(path.resolve(root));

// Benchmark slug → catalogue name, and how to add the model when the catalogue lacks it.
const CATALOGUE: Record<string, { name: string; provider: string; family: string }> = {
  "gpt-6-luna": { name: "GPT-6 Luna", provider: "OpenAI", family: "proprietary" },
  "gemini-4-hydrogen": { name: "Gemini 4 Hydrogen", provider: "Google", family: "proprietary" },
  "claude-sonnet-5.5": { name: "Claude Sonnet 5.5", provider: "Anthropic", family: "proprietary" },
  "claude-opus-5.5": { name: "Claude Opus 5.5", provider: "Anthropic", family: "proprietary" },
  "qwen4-max": { name: "Qwen4-Max", provider: "Alibaba Cloud", family: "proprietary" },
  "qwen3.5-9b": { name: "Qwen3.5-9B", provider: "Alibaba Qwen", family: "open_weight" },
  "gemma-4-31b": { name: "Gemma 4 31B", provider: "Google", family: "open_weight" },
  "glm-5.3-flash": { name: "GLM-5.3-Flash", provider: "Zhipu / Z.ai", family: "open_weight" },
  "mistral-large-4": { name: "Mistral Large 4", provider: "Mistral", family: "open_weight" },
  "deepseek-v4.1-flash": { name: "DeepSeek-V4.1-Flash", provider: "DeepSeek", family: "open_weight" },
};

interface Line {
  question_id: string;
  provider: string | null;
  option_order: string[];
  chosen_option: string | null;
  correct_option: string;
  error: string | null;
  raw_output: string | null;
  tokens_in: number | null;
  tokens_out: number | null;
  cost: number | null;
  latency_ms: number | null;
  at: string;
}

const roster: { slug: string; openrouter: string; note?: string }[] = JSON.parse(fs.readFileSync(path.join(root, "models.json"), "utf8"));
const questionIds = new Set(
  fs.readFileSync(path.join(root, "questions.raw.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l).id as string),
);

// skipped.json, if present, names models that were not run on this folder's questions, with the reason.
const skippedFile = path.join(root, "skipped.json");
const skipped: Record<string, string> = fs.existsSync(skippedFile) ? JSON.parse(fs.readFileSync(skippedFile, "utf8")) : {};
for (const slug of Object.keys(skipped)) console.warn(`Skipping ${slug}: ${skipped[slug]}`);

const runs = roster.filter((m) => !(m.slug in skipped)).map((m) => {
  if (!CATALOGUE[m.slug]) throw new Error(`No catalogue name for ${m.slug}`);
  const latest = new Map<string, Line>();
  for (const l of fs.readFileSync(path.join(root, "runs", `${m.slug}.jsonl`), "utf8").trim().split("\n")) {
    const a: Line = JSON.parse(l);
    latest.set(a.question_id, a);
  }
  // Same checks as site-data.py: every question answered, no failed calls left.
  if (latest.size !== questionIds.size || ![...latest.keys()].every((id) => questionIds.has(id))) throw new Error(`${m.slug} hasn't answered every question`);
  const failed = [...latest.values()].filter((a) => a.error && a.error !== "no-letter");
  if (failed.length) throw new Error(`${m.slug} has ${failed.length} failed calls`);
  return { model: m, answers: [...latest.values()] };
});

const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1, onnotice: () => {} });

await sql.begin(async (tx) => {
  // A question whose correct option changed since the run would be scored against the wrong answer.
  const current = await tx<{ id: string; correct_option: string }[]>`
    select id, correct_option from questions where id = any(${[...questionIds]}::uuid[])`;
  const correctNow = new Map(current.map((q) => [q.id, q.correct_option]));
  const missing = [...questionIds].filter((id) => !correctNow.has(id));
  if (missing.length) throw new Error(`${missing.length} questions are no longer in the database, e.g. ${missing[0]}`);
  const changed = runs[0].answers.filter((a) => correctNow.get(a.question_id) !== a.correct_option);
  if (changed.length) console.warn(`${changed.length} questions have a different correct option now than when the run was made.`);

  let added = 0;
  for (const { model, answers } of runs) {
    const c = CATALOGUE[model.slug];
    await tx`
      insert into models (name, provider, model_id, family, notes, active, sort)
      values (${c.name}, ${c.provider}, ${model.openrouter}, ${c.family}, ${`Benchmarked through OpenRouter (${run}).`}, false, 300)
      on conflict (name) do nothing`;
    const [{ id }] = await tx<{ id: number }[]>`select id from models where name = ${c.name}`;
    const rows = answers.map((a) => ({
      question_id: a.question_id,
      model_id: id,
      option_order: tx.json(a.option_order),
      chosen_option: a.chosen_option,
      raw_output: a.raw_output,
      source: "api",
      // The wording the app's own runner uses for the same failure.
      error: a.error === "no-letter" ? "Couldn't find an option letter in the reply." : a.error,
      tokens_in: a.tokens_in,
      tokens_out: a.tokens_out,
      latency_ms: a.latency_ms,
      cost: a.cost,
      served_by: a.provider,
      run,
      created_at: a.at,
    }));
    for (let i = 0; i < rows.length; i += 500) {
      const done = await tx`
        insert into model_answers ${tx(rows.slice(i, i + 500))}
        on conflict (run, model_id, question_id) where run is not null do nothing returning 1`;
      added += done.length;
    }
    console.log(`${c.name}: ${answers.length} answers`);
  }
  console.log(`Added ${added} new rows for run ${run}.`);
});
await sql.end();
