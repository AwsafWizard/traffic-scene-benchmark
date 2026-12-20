import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sql } from "./db";
import { withMarks } from "./markedImage";
import type { Mark } from "./marks";
import { imageBytes, type StoredImage } from "./storage";

/**
 * The full dataset for outside researchers, built at download time as one tar stream: the
 * README and scripts from dataset-kit/, every question answered in a benchmark run (current
 * answer keys and statuses, people as pseudonyms), every model's answers, the splits, and the
 * images exactly as the models got them (Cloudinary, marks drawn in). The layout and splits are
 * those of dataset-kit/code: make_splits.py there rebuilds the same splits from the files.
 */

const KIT = path.join(process.cwd(), "dataset-kit");
const KIT_FILES = ["README.md", "code/dhakavqa.py", "code/score.py", "code/make_splits.py", "code/evaluate.py", "config/models.json"];
const TOP = "DhakaDrive-VQA";
/** How import-answers.mts stores a reply with no option letter. */
const NO_LETTER = "Couldn't find an option letter in the reply.";

interface Published { slug: string; tier: string; openrouter: string }
interface Option { id: string; text: string }
interface Question {
  id: string;
  code: string;
  set: string;
  type: "mcq" | "free_text";
  status: string;
  prompt: string;
  options: Option[];
  answer: string;
  answer_text: string;
  category: string;
  category_name: string;
  subtype: string;
  subtype_name: string;
  verifiability: string;
  marks: Mark[];
  image: string;
  image_id: string;
  image_width: number | null;
  image_height: number | null;
  tags: Record<string, string[]>;
  sprint: string;
  setter: string;
  blind_answers: { annotator: string; role: string; choice: string }[];
}

async function loadQuestions(): Promise<{ questions: Question[]; stored: Map<string, StoredImage>; runs: string[] }> {
  const runs = (await sql<{ run: string }[]>`
    select run from model_answers where run is not null group by run order by min(created_at)`).map((r) => r.run);
  const rows = await sql`
    with first_run as (
      select distinct on (question_id) question_id, run from model_answers where run is not null order by question_id, created_at)
    select q.id, q.code, f.run, q.question_type, q.status, q.prompt, q.options, q.correct_option, q.verifiability, q.marks,
      q.author_id, c.code as category, c.name as category_name, st.code as subtype, st.name as subtype_name,
      sp.name as sprint, i.id as image_id, i.storage, i.storage_key, i.version, i.width, i.height,
      coalesce((select json_object_agg(g.name, g.tags) from (
        select g.name, json_agg(tg.name order by tg.sort) as tags from image_tags it join tags tg on tg.id = it.tag_id
        join tag_groups g on g.id = tg.group_id where it.image_id = q.image_id group by g.name) g), '{}') as tags,
      coalesce((select json_agg(json_build_object('checker', k.checker_id, 'role', k.role, 'choice', k.blind_choice) order by k.created_at)
        from checks k where k.question_id = q.id and k.blind_choice is not null), '[]') as blind
    from first_run f join questions q on q.id = f.question_id join subtypes st on st.id = q.subtype_id
    join categories c on c.id = st.category_id join sprints sp on sp.id = q.sprint_id join images i on i.id = q.image_id
    order by array_position(${runs}::text[], f.run), c.sort, st.sort, q.code`;
  const alias = new Map<string, string>();
  const pseudonym = (id: string) => {
    if (!alias.has(id)) alias.set(id, `A${String(alias.size + 1).padStart(3, "0")}`);
    return alias.get(id)!;
  };
  const stored = new Map<string, StoredImage>();
  const questions = rows.map((r): Question => {
    stored.set(r.id, { id: r.image_id, storage: r.storage, storage_key: r.storage_key, version: r.version });
    const options = r.options as Option[];
    const setter = pseudonym(r.author_id);
    return {
      id: r.id, code: r.code, set: `set${runs.indexOf(r.run) + 1}`,
      type: r.question_type === "mcq" ? "mcq" : "free_text", status: r.status, prompt: r.prompt, options,
      answer: r.correct_option, answer_text: options.find((o) => o.id === r.correct_option)?.text ?? "",
      category: r.category, category_name: r.category_name, subtype: r.subtype, subtype_name: r.subtype_name,
      verifiability: r.verifiability, marks: r.marks as Mark[],
      image: `images/${r.id}.jpg`, image_id: r.image_id, image_width: r.width, image_height: r.height,
      tags: r.tags, sprint: r.sprint, setter,
      blind_answers: (r.blind as { checker: string; role: string; choice: string }[]).map((b) => ({ annotator: pseudonym(b.checker), role: b.role, choice: b.choice })),
    };
  });
  return { questions, stored, runs };
}

/** Each benchmarked model's latest answer per question, as model_outputs/<slug>.jsonl lines, and which MCQs it got right. */
async function* modelOutputs(questions: Question[], published: Published[], right: Map<string, Map<string, boolean>>) {
  const models = await sql<{ id: number; name: string; model_id: string | null }[]>`
    select m.id, m.name, m.model_id from models m
    where exists (select 1 from model_answers a where a.model_id = m.id and a.run is not null) order by m.name`;
  for (const m of models) {
    // The catalogue names are the published slugs with spaces as dashes ("Gemma 4 31B" → gemma-4-31b).
    const slug = m.name.toLowerCase().replace(/\s+/g, "-");
    const openrouter = published.find((p) => p.slug === slug)?.openrouter ?? m.model_id;
    const rows = await sql`
      select distinct on (question_id) question_id, option_order, chosen_option, error, raw_output, tokens_in, tokens_out,
        cost, latency_ms, served_by, created_at
      from model_answers where model_id = ${m.id} and run is not null order by question_id, created_at desc`;
    const mine = new Map<string, boolean>();
    const lines: string[] = [];
    const answers = new Map(rows.map((a) => [a.question_id as string, a]));
    for (const q of questions) {
      const a = answers.get(q.id);
      if (!a) continue;
      const correct = q.type === "mcq" ? a.chosen_option !== null && a.chosen_option === q.answer : null;
      if (q.type === "mcq") mine.set(q.id, Boolean(correct));
      lines.push(JSON.stringify({
        question_id: q.id, code: q.code, type: q.type, model: slug, model_id: openrouter, provider: a.served_by,
        option_order: a.option_order ?? [], chosen_option: a.chosen_option,
        error: a.error === NO_LETTER ? "no-letter" : a.error, raw_output: a.raw_output,
        tokens_in: a.tokens_in, tokens_out: a.tokens_out, cost_usd: a.cost === null ? null : Number(a.cost),
        latency_ms: a.latency_ms, at: (a.created_at as Date).toISOString(), correct,
      }));
    }
    right.set(slug, mine);
    yield [`model_outputs/${slug}.jsonl`, Buffer.from(lines.join("\n") + "\n")] as const;
  }
}

/** The splits, exactly as dataset-kit/code/make_splits.py builds them (see there for what each means). */
function buildSplits(questions: Question[], right: Map<string, Map<string, boolean>>, published: Published[]) {
  const ids = (qs: Question[]) => qs.map((q) => q.id);
  const mcq = questions.filter((q) => q.type === "mcq");
  const free = questions.filter((q) => q.type === "free_text");
  const plain: Record<string, string[]> = {
    mcq_all: ids(mcq),
    mcq_accepted: ids(mcq.filter((q) => q.status === "accepted")),
    mcq_not_accepted: ids(mcq.filter((q) => q.status !== "accepted")),
    ...Object.fromEntries([...new Set(mcq.map((q) => q.set))].sort().map((s) => [`${s}_mcq`, ids(mcq.filter((q) => q.set === s))])),
    free_text_all: ids(free),
    free_text_accepted: ids(free.filter((q) => q.status === "accepted")),
  };
  const models = published.map((p) => p.slug).filter((s) => right.has(s));
  const proprietary = published.filter((p) => p.tier.startsWith("proprietary") && right.has(p.slug)).map((p) => p.slug);
  // The hard splits use only the questions every published model answered.
  const base = plain.mcq_all.filter((id) => models.every((m) => right.get(m)!.has(id)));
  const r = Object.fromEntries(models.map((m) => [m, base.map((id) => right.get(m)!.get(id) === true)]));
  const nRight = base.map((_, k) => models.filter((m) => r[m][k]).length);
  const hits = Object.fromEntries(models.map((m) => [m, r[m].filter(Boolean).length]));
  const frontier = [...models].sort((a, b) => hits[b] - hits[a]).slice(0, 2);
  const both = base.map((_, k) => frontier.every((m) => r[m][k]));
  const keep = (pred: (k: number) => boolean) => base.filter((_, k) => pred(k));
  const order = base.map((_, k) => k).sort((a, b) => nRight[b] - nRight[a] || Number(both[b]) - Number(both[a]));
  const fewest = (met: (h: Record<string, number>, n: number) => boolean) => {
    const h = { ...hits };
    let gone = 0;
    while (gone < order.length && !met(h, base.length - gone)) {
      for (const m of models) h[m] -= Number(r[m][order[gone]]);
      gone++;
    }
    return gone;
  };
  const without = (n: number) => {
    const gone = new Set(order.slice(0, n));
    return keep((k) => !gone.has(k));
  };
  // Whole numbers only, so "under 60%" and "at most 65%" are exact.
  const meanUnder65 = fewest((h, n) => models.reduce((a, m) => a + h[m], 0) * 100 < 65 * models.length * n);
  const everyMax65 = fewest((h, n) => models.every((m) => h[m] * 100 <= 65 * n));
  const everyUnder60 = fewest((h, n) => models.every((m) => h[m] * 100 < 60 * n));
  return {
    ...plain,
    hard_no_all_right: keep((k) => nRight[k] < models.length),
    hard_no_proprietary_all_right: keep((k) => !proprietary.every((m) => r[m][k])),
    hard_no_frontier_both_right: keep((k) => !both[k]),
    hard_mean_under65: without(meanUnder65),
    hard_every_max65: without(everyMax65),
    hard_every_under60: without(everyUnder60),
    hard_every_under60_minus90: without(Math.min(order.length, everyUnder60 + 90)),
  };
}

async function* entries(images: boolean) {
  for (const f of KIT_FILES) yield [f, fs.readFileSync(path.join(KIT, f))] as const;
  const published: Published[] = JSON.parse(fs.readFileSync(path.join(KIT, "config/models.json"), "utf8"));
  const { questions, stored, runs } = await loadQuestions();
  yield ["data/questions.jsonl", Buffer.from(questions.map((q) => JSON.stringify(q)).join("\n") + "\n")] as const;
  const right = new Map<string, Map<string, boolean>>();
  yield* modelOutputs(questions, published, right);
  for (const [name, list] of Object.entries(buildSplits(questions, right, published))) {
    yield [`splits/${name}.txt`, Buffer.from(list.map((id) => `${id}\n`).join(""))] as const;
  }
  yield ["data/about.json", Buffer.from(JSON.stringify({
    built_at: new Date().toISOString(),
    sets: runs.map((run, i) => ({ set: `set${i + 1}`, run })),
    questions: questions.length,
    mcq: questions.filter((q) => q.type === "mcq").length,
    free_text: questions.filter((q) => q.type === "free_text").length,
    models: [...right.keys()],
    images_included: images,
  }, null, 2) + "\n")] as const;
  if (!images) return;
  // A few images in flight at once; each settles to a value or an error, so none goes unhandled.
  const fetchOne = (q: Question) =>
    imageBytes(stored.get(q.id)!).then((img) => withMarks(img, q.marks)).then((img) => ({ img }), (error: unknown) => ({ error }));
  const AHEAD = 4;
  const pending = questions.slice(0, AHEAD).map(fetchOne);
  for (let i = 0; i < questions.length; i++) {
    if (i + AHEAD < questions.length) pending.push(fetchOne(questions[i + AHEAD]));
    let got = await pending[i];
    if ("error" in got) got = await fetchOne(questions[i]); // one retry
    if ("error" in got) throw new Error(`Image for ${questions[i].code} failed: ${String(got.error)}`);
    yield [questions[i].image, got.img.data] as const;
  }
}

/** A ustar header: name, size and time, everything else fixed. */
function tarHeader(name: string, size: number, mtime: number): Buffer {
  const h = Buffer.alloc(512);
  h.write(name, 0, 100, "utf8");
  h.write("0000644\0", 100);
  h.write("0000000\0", 108);
  h.write("0000000\0", 116);
  h.write(`${size.toString(8).padStart(11, "0")}\0`, 124);
  h.write(`${mtime.toString(8).padStart(11, "0")}\0`, 136);
  h.write("        ", 148);
  h.write("0", 156);
  h.write("ustar\0" + "00", 257);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return h;
}

/** The dataset as a tar stream, files in the order above, ending with SHA256SUMS of everything before it. */
export function datasetTar({ images }: { images: boolean }): ReadableStream<Uint8Array> {
  const files = entries(images);
  const mtime = Math.floor(Date.now() / 1000);
  const sums: string[] = [];
  const pack = (name: string, data: Buffer) => {
    const pad = (512 - (data.length % 512)) % 512;
    return Buffer.concat([tarHeader(`${TOP}/${name}`, data.length, mtime), data, Buffer.alloc(pad)]);
  };
  return new ReadableStream({
    async pull(controller) {
      const next = await files.next();
      if (next.done) {
        controller.enqueue(pack("SHA256SUMS", Buffer.from(sums.join("\n") + "\n")));
        controller.enqueue(Buffer.alloc(1024));
        controller.close();
        return;
      }
      const [name, data] = next.value;
      sums.push(`${crypto.createHash("sha256").update(data).digest("hex")}  ${name}`);
      controller.enqueue(pack(name, data));
    },
    async cancel() {
      await files.return(undefined);
    },
  });
}
