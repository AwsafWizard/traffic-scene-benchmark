/**
 * Writes one benchmark run, as imported into model_answers (import-answers.mts), back out as
 * the folder site-data.py reads: questions.raw.jsonl, questions.people.jsonl, models.json,
 * runs/<slug>.jsonl, and skipped.json for roster models with no answers in the run. Useful
 * for a run that isn't in the dataset archive (from-kit.py), such as benchmark-3.
 *
 *   ENV_FILE=.env.move npx tsx scripts/bench/from-db.mts benchmark-3 <roster models.json> <out folder>
 *
 * The roster is an existing run's models.json, since every folder given to site-data.py needs
 * the same models; they're matched to the catalogue by name, as import-answers.mts does.
 * Questions carry their status and answer key as they are now. Reads only, in one read-only
 * transaction. DATABASE_URL comes from the environment, else from ENV_FILE (default .env.local).
 */
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";

const envFile = process.env.ENV_FILE ?? ".env.local";
if (!process.env.DATABASE_URL && fs.existsSync(envFile)) process.loadEnvFile(envFile);
const [run, rosterFile, out] = process.argv.slice(2);
if (!run || !rosterFile || !out || !process.env.DATABASE_URL) {
  console.error("Usage: ENV_FILE=… npx tsx scripts/bench/from-db.mts <run> <roster models.json> <out folder>   (needs DATABASE_URL)");
  process.exit(1);
}

type RosterModel = { slug: string; name: string };
const roster: RosterModel[] = JSON.parse(fs.readFileSync(rosterFile, "utf8"));
// "Claude Opus 5.5 (minimal thinking)" in the roster is "Claude Opus 5.5" in the catalogue.
const bare = (name: string) => name.replace(/\s*\(.*\)$/, "").trim();

const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1, onnotice: () => {} });

const { questions, people, answers } = await sql.begin("read only", async (tx) => {
  const ids = tx`select distinct question_id from model_answers where run = ${run}`;
  const questions = await tx`
    select q.id, q.code, q.prompt, q.question_type, q.status, q.options, q.correct_option,
      c.code as category, c.name as category_name, st.code as subtype, st.name as subtype_name,
      q.verifiability, q.marks, q.image_id, s.name as sprint,
      coalesce((select json_object_agg(g.name, g.tags) from (
        select tg.name, json_agg(t.name order by t.sort, t.name) as tags
        from image_tags it join tags t on t.id = it.tag_id join tag_groups tg on tg.id = t.group_id
        where it.image_id = q.image_id group by tg.name, tg.sort order by tg.sort) g), '{}') as tags
    from questions q
    join subtypes st on st.id = q.subtype_id join categories c on c.id = st.category_id
    join sprints s on s.id = q.sprint_id
    where q.id in (${ids})
    order by q.code`;
  const people = await tx`
    select q.id, q.author_id, q.sprint_id, q.created_at,
      coalesce((select json_agg(json_build_object('checker_id', k.checker_id, 'role', k.role, 'blind_choice', k.blind_choice)
        order by k.created_at) from checks k where k.question_id = q.id), '[]') as checks
    from questions q where q.id in (${ids})`;
  const answers = await tx`
    select m.name as model, a.question_id, a.chosen_option, a.option_order, a.cost::float8 as cost,
      a.tokens_in, a.tokens_out, a.latency_ms, a.served_by as provider, a.created_at as at, a.error
    from model_answers a join models m on m.id = a.model_id
    where a.run = ${run}
    order by a.created_at`;
  return { questions, people, answers };
});
await sql.end();

if (questions.length === 0) {
  console.error(`No answers stored for run "${run}".`);
  process.exit(1);
}

const slugOf = new Map(roster.map((m) => [bare(m.name), m.slug]));
const unknown = [...new Set(answers.map((a) => a.model as string))].filter((name) => !slugOf.has(name));
if (unknown.length) {
  console.error(`Not in the roster: ${unknown.join(", ")}`);
  process.exit(1);
}

const NO_LETTER = "Couldn't find an option letter in the reply.";
const jsonl = (rows: object[]) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : d);
fs.mkdirSync(path.join(out, "runs"), { recursive: true });
fs.writeFileSync(path.join(out, "questions.raw.jsonl"), jsonl(questions));
fs.writeFileSync(path.join(out, "questions.people.jsonl"), jsonl(people.map((p) => ({ ...p, created_at: iso(p.created_at) }))));
fs.writeFileSync(path.join(out, "models.json"), JSON.stringify(roster, null, 2) + "\n");

const skipped: Record<string, string> = {};
for (const m of roster) {
  const mine = answers.filter((a) => slugOf.get(a.model) === m.slug);
  if (mine.length === 0) {
    skipped[m.slug] = `No ${run} answers in the database.`;
    continue;
  }
  const lines = mine.map((a) => {
    const { model, at, ...rest } = a;
    void model;
    // import-answers.mts stored the run files' "no-letter" as the app's message; site-data.py wants the code.
    return { ...rest, at: iso(at), error: rest.error === NO_LETTER ? "no-letter" : rest.error };
  });
  fs.writeFileSync(path.join(out, "runs", `${m.slug}.jsonl`), jsonl(lines));
}
if (Object.keys(skipped).length) fs.writeFileSync(path.join(out, "skipped.json"), JSON.stringify(skipped, null, 2) + "\n");

console.log(
  `${run}: ${questions.length} questions, ${answers.length} answers from ${roster.length - Object.keys(skipped).length} of ${roster.length} models` +
    (Object.keys(skipped).length ? ` (no answers: ${Object.keys(skipped).join(", ")})` : "") +
    ` → ${out}`,
);
