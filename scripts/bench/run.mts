/**
 * Runs the frozen benchmark against OpenRouter, entirely from the local folder:
 * questions.raw.jsonl, images/<id>.jpg (marks already drawn) and models.json.
 * Prompt, option shuffling and letter parsing are the app's own (src/server/models.ts),
 * so answers match what the app would record. Never touches the database.
 * Description (free-text) questions get the same opening and the question, and their
 * reply is kept as is, ungraded: rubric grading comes later. Every request asks
 * providers not to log or train on it (provider.data_collection: "deny").
 *
 * One JSONL line per answer in <dir>/runs/<slug>.jsonl. Resumable: a question
 * already answered without error is skipped, so just rerun after a failure.
 *
 *   OPENROUTER_API_KEY=… npx tsx --import ./scripts/bench/server-only.mjs scripts/bench/run.mts \
 *     ../benchmark-v0.1 [model-slug,…|all] [--limit N (evenly spaced, for smoke tests)] [--concurrency N]
 */
import fs from "node:fs/promises";
import path from "node:path";

// db.ts insists on a URL at import; point it at a closed port so nothing can reach a real database.
process.env.DATABASE_URL = "postgres://offline@127.0.0.1:1/none";
const { buildPrompt, sceneIntro, newOrder, parseLetter, openAIBody, openAIText } = await import("../../src/server/models");

interface Question { id: string; code: string; question_type: string; status?: string; prompt: string; options: { id: string; text: string }[]; correct_option: string; marks: unknown[] }
interface Model { slug: string; name: string; openrouter: string; options: Record<string, unknown> }

const [dir, which = "all", ...rest] = process.argv.slice(2);
const flag = (name: string, fallback: number) => {
  const i = rest.indexOf(name);
  return i >= 0 ? Number(rest[i + 1]) : fallback;
};
const limit = flag("--limit", Infinity);
const concurrency = flag("--concurrency", 6);
const key = process.env.OPENROUTER_API_KEY;
if (!dir || !key) throw new Error("Pass the benchmark folder and set OPENROUTER_API_KEY.");

const readJsonl = async <T,>(file: string): Promise<T[]> =>
  (await fs.readFile(file, "utf8").catch(() => "")).split("\n").filter(Boolean).map((l) => JSON.parse(l));

const all = await readJsonl<Question>(path.join(dir, "questions.raw.jsonl"));
// --limit takes evenly spaced questions; the file is sorted by category, so a smoke test spans all of them.
const step = Math.max(1, Math.floor(all.length / Math.min(limit, all.length)));
const questions = all.filter((_, i) => i % step === 0).slice(0, limit);
const roster: Model[] = JSON.parse(await fs.readFile(path.join(dir, "models.json"), "utf8"));
const models = which === "all" ? roster : roster.filter((m) => which.split(",").includes(m.slug));
if (models.length === 0) throw new Error(`No model matches "${which}".`);
await fs.mkdir(path.join(dir, "runs"), { recursive: true });

async function ask(model: Model, q: Question) {
  const free = q.question_type === "description";
  const order = free ? [] : newOrder(q.options);
  const prompt = free
    ? `${sceneIntro(q.marks.length > 0)}\n\nQuestion: ${q.prompt}\n\nAnswer in one or two sentences.`
    : buildPrompt(q.prompt, q.options, order, q.marks.length > 0);
  const image = { data: (await fs.readFile(path.join(dir, "images", `${q.id}.jpg`))).toString("base64"), type: "image/jpeg" };
  const sent = openAIBody(model.openrouter, prompt, image, model.options);
  const routing = { ...(sent as { provider?: object }).provider, data_collection: "deny" };
  const body = { max_tokens: 16000, ...sent, provider: routing, usage: { include: true } };
  const started = Date.now();
  let text = "", error: string | null = null, usage: Record<string, number> = {}, provider: string | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(600_000),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || json.error) throw new Error(json.error?.message ?? `HTTP ${response.status}`);
      text = openAIText(json);
      usage = json.usage ?? {};
      provider = json.provider ?? null;
      error = null;
      break;
    } catch (e) {
      error = e instanceof Error ? e.message.slice(0, 500) : "Request failed";
      await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)));
    }
  }
  const chosen = error || free ? null : parseLetter(text, order);
  if (!error && !free && !chosen) error = "no-letter";
  if (!error && free && !text.trim()) error = "empty reply";
  return {
    question_id: q.id, code: q.code, question_type: q.question_type, status: q.status ?? null, model: model.slug, openrouter: model.openrouter, provider,
    option_order: order, chosen_option: chosen, correct_option: q.correct_option, correct: free ? null : chosen === q.correct_option,
    error, raw_output: text.slice(0, 20000),
    tokens_in: usage.prompt_tokens ?? null, tokens_out: usage.completion_tokens ?? null, cost: usage.cost ?? null,
    latency_ms: Date.now() - started, at: new Date().toISOString(),
  };
}

for (const model of models) {
  const file = path.join(dir, "runs", `${model.slug}.jsonl`);
  // An error other than no-letter is retried on the next run; a parsed or unparseable reply is final.
  const finished = new Set(
    (await readJsonl<{ question_id: string; error: string | null }>(file))
      .filter((a) => !a.error || a.error === "no-letter").map((a) => a.question_id),
  );
  const queue = questions.filter((q) => !finished.has(q.id));
  let done = 0, right = 0, failed = 0, cost = 0;
  console.log(`${model.name}: ${queue.length} to ask (${finished.size} already done)`);
  const worker = async () => {
    while (queue.length) {
      const answer = await ask(model, queue.shift()!);
      await fs.appendFile(file, JSON.stringify(answer) + "\n");
      done++; right += Number(answer.correct); failed += Number(Boolean(answer.error)); cost += answer.cost ?? 0;
      if (done % 25 === 0 || !queue.length) console.log(`  ${done}/${done + queue.length} · right ${right} · errors ${failed} · $${cost.toFixed(3)}`);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
}
