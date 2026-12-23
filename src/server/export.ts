import "server-only";
import { blurredLink } from "./blur";
import { datasetWhere } from "./datasets";
import { sql } from "./db";
import type { Mark } from "./marks";
import type { Option } from "./questions";
import { imageSrc } from "./storage";

/**
 * The dataset as files. Every question comes with two image links, the original and its
 * blurred copy (see blur.ts). Both are signed, so anyone holding an export can open those
 * images: treat exports as private. The links stop working after about six days (R2 signs
 * links for at most seven); export again for fresh ones.
 */

const EXPORT_LINK_SECONDS = 6 * 24 * 60 * 60;

export interface ExportFilters {
  sprintId: number | null;
  /** A status, "all" for every status, or unset for everything except dropped. */
  status?: string;
  /** A question list's name (question_lists). */
  list?: string;
  /** A question set (see datasets.ts). It says which statuses to include, so leave `status` out. */
  dataset?: string;
  /** This site's address, for links to the blurred images. */
  origin?: string;
}

/** Rows by the question they belong to, so each question finds its own without going through them all. */
function byQuestion<T extends { question_id?: string }>(rows: readonly T[]): (id: string) => T[] {
  const groups = new Map<string | undefined, T[]>();
  for (const r of rows) {
    const group = groups.get(r.question_id);
    if (group) group.push(r);
    else groups.set(r.question_id, [r]);
  }
  return (id) => groups.get(id) ?? [];
}

export async function exportRecords(f: ExportFilters) {
  const inDataset = f.dataset ? datasetWhere(f.dataset) : null;
  if (f.dataset && !inDataset) throw new Error("There's no such question set.");
  const questions = await sql`
    select q.id, q.code, q.prompt, q.options, q.correct_option, q.status, q.resolution, q.admin_note, q.verifiability, q.question_type,
      q.marks, q.created_at, s.name as sprint,
      (select json_build_object('text', t.trace, 'source', t.source) from question_traces t where t.question_id = q.id) as trace,
      c.code as category_code, c.name as category_name,
      st.code as subtype_code, st.name as subtype_name, u.username as setter,
      i.id as image_id, i.storage, i.storage_key, i.version, i.width, i.height,
      i.source_repo, i.source_video, i.source_time, i.number as image_number,
      d.image_id is not null as has_blurred, coalesce(r.done, false) as blur_reviewed, coalesce(r.verdict = 'drop', false) as left_out,
      coalesce(r.flags, '{}') as image_flags
    from questions q join sprints s on s.id = q.sprint_id join subtypes st on st.id = q.subtype_id
    join categories c on c.id = st.category_id join users u on u.id = q.author_id join images i on i.id = q.image_id
    left join image_detections d on d.image_id = i.id left join image_reviews r on r.image_id = i.id
    where ${f.sprintId ? sql`q.sprint_id = ${f.sprintId}` : sql`true`}
      and ${inDataset ?? sql`true`}
      and ${f.dataset || f.status === "all" ? sql`true` : f.status ? sql`q.status = ${f.status}` : sql`q.status <> 'dropped'`}
      and ${f.list ? sql`q.id in (select question_id from question_list_items where list = ${f.list})` : sql`true`}
    order by c.sort, st.sort, q.code`;
  const ids = questions.map((q) => q.id as string);
  if (ids.length === 0) return [];

  const checks = await sql`
    select c.question_id, u.username as checker, c.role, c.blind_choice, c.blind_note, c.judgment,
      c.judgment_reason, c.odd_one, extract(epoch from (c.blind_at - c.opened_at))::int as seconds
    from checks c join users u on u.id = c.checker_id where c.question_id = any(${ids}::uuid[])
    order by c.blind_at nulls last`;
  const tags = await sql`
    select q.id as question_id, g.name as group, t.name as tag from questions q
    join image_tags it on it.image_id = q.image_id join tags t on t.id = it.tag_id join tag_groups g on g.id = t.group_id
    where q.id = any(${ids}::uuid[]) order by g.sort, t.sort`;
  // Each model's latest answer, a benchmark run's before one asked for by hand.
  const models = await sql`
    select distinct on (a.question_id, a.model_id) a.question_id, m.name as model, m.model_id, a.chosen_option, a.source, a.error,
      a.run, a.raw_output, a.option_order, a.tokens_in, a.tokens_out, a.cost, a.latency_ms, a.served_by, a.created_at
    from model_answers a join models m on m.id = a.model_id where a.question_id = any(${ids}::uuid[])
    order by a.question_id, a.model_id, (a.run is not null) desc, a.created_at desc`;
  const people = await sql<{ question_id: string; answered: number; right: number }[]>`
    select h.question_id, count(*)::int as answered, count(*) filter (where h.chosen_option = q.correct_option)::int as right
    from human_baseline_answers h join questions q on q.id = h.question_id
    where h.chosen_option is not null and h.question_id = any(${ids}::uuid[]) group by h.question_id`;
  const [checksOf, tagsOf, modelsOf, peopleOf] = [byQuestion(checks), byQuestion(tags), byQuestion(models), byQuestion(people)];

  return questions.map((q) => {
    const options = q.options as Option[];
    const open = q.question_type === "description";
    const text = (id: string | null) => (id ? (options.find((o) => o.id === id)?.text ?? id) : null);
    const tagMap: Record<string, string[]> = {};
    for (const t of tagsOf(q.id)) (tagMap[t.group] ??= []).push(t.tag);
    const answers = modelsOf(q.id);
    const inRun = answers.filter((m) => m.run !== null);
    return {
      id: q.id as string,
      code: q.code as string,
      sprint: q.sprint as string,
      category: { code: q.category_code as string, name: q.category_name as string },
      subtype: { code: q.subtype_code as string, name: q.subtype_name as string },
      verifiability: q.verifiability as string,
      type: q.question_type as string,
      question: q.prompt as string,
      // A description question has no options: its answer is the setter's own words.
      options: open ? [] : options.map((o) => o.text),
      answer: text(q.correct_option),
      status: q.status as string,
      resolution: q.resolution as string | null,
      admin_note: q.admin_note as string | null,
      setter: q.setter as string,
      image: {
        id: q.image_id as string,
        // Its number on the Images page.
        number: q.image_number as number,
        original_url: imageSrc({ id: q.image_id, storage: q.storage, storage_key: q.storage_key, version: q.version }, undefined, EXPORT_LINK_SECONDS),
        // The original with faces, plates and drawn boxes hidden; null until the detector has been through it.
        blurred_url: q.has_blurred ? blurredLink(f.origin ?? "", q.image_id, EXPORT_LINK_SECONDS) : null,
        // False: nobody has checked what's blurred yet, so something may still be showing.
        blur_reviewed: q.blur_reviewed as boolean,
        // The reviewer said to leave this image out of the published dataset.
        left_out: q.left_out as boolean,
        flags: q.image_flags as string[],
        width: q.width as number | null,
        height: q.height as number | null,
        source_repo: q.source_repo as string | null,
        source_video: q.source_video as string | null,
        source_time: q.source_time as number | null,
      },
      // Boxes and pen strokes the setter drew, in fractions of the image's width and height.
      marks: q.marks as Mark[],
      // Why the answer is correct, in one sentence (see question_traces); null when there's none.
      reasoning_trace: (q.trace as { text: string; source: string } | null) ?? null,
      tags: tagMap,
      checks: checksOf(q.id).map((c) => ({
          checker: c.checker as string,
          role: c.role as string | null,
          blind_answer: ["none", "cant_tell", "typed"].includes(c.blind_choice) ? c.blind_choice : text(c.blind_choice),
          blind_note: c.blind_note as string | null,
          judgment: c.judgment as string | null,
          reason: c.judgment_reason as string | null,
          odd_one: c.odd_one as string | null,
          seconds: c.seconds as number | null,
        })),
      // How the benchmark went on this question. A reply with no usable answer counts as wrong.
      // Free-text questions aren't marked automatically, so they have no `right`.
      benchmark: {
        models: inRun.length,
        right: open || inRun.length === 0 ? null : inRun.filter((m) => m.chosen_option === q.correct_option).length,
        people: peopleOf(q.id)[0]?.answered ?? 0,
        people_right: open ? null : (peopleOf(q.id)[0]?.right ?? 0),
      },
      model_answers: answers.map((m) => ({
          model: m.model as string,
          model_id: m.model_id as string | null,
          answer: text(m.chosen_option),
          correct: m.chosen_option === null ? null : m.chosen_option === q.correct_option,
          source: m.source as string,
          error: m.error as string | null,
          // The benchmark run it's from; null for an answer asked for on the site.
          run: m.run as string | null,
          reply: m.raw_output as string | null,
          // The options in the order this model saw them.
          options_shown: ((m.option_order as string[] | null) ?? []).map((o) => text(o)),
          tokens_in: m.tokens_in as number | null,
          tokens_out: m.tokens_out as number | null,
          cost_usd: m.cost === null ? null : Number(m.cost),
          latency_ms: m.latency_ms as number | null,
          served_by: m.served_by as string | null,
          at: (m.created_at as Date).toISOString(),
        })),
      created_at: (q.created_at as Date).toISOString(),
    };
  });
}

type Record_ = Awaited<ReturnType<typeof exportRecords>>[number];

/** Each model's score over the exported multiple-choice questions, from its benchmark answers, best first. */
export function modelScores(records: Record_[]) {
  const scores = new Map<string, { model: string; model_id: string | null; answered: number; right: number }>();
  for (const r of records) {
    if (r.type === "description") continue;
    for (const a of r.model_answers) {
      if (a.run === null) continue;
      const s = scores.get(a.model) ?? { model: a.model, model_id: a.model_id, answered: 0, right: 0 };
      s.answered++;
      if (a.correct) s.right++;
      scores.set(a.model, s);
    }
  }
  return [...scores.values()]
    .map((s) => ({ ...s, accuracy: Math.round((s.right / s.answered) * 10_000) / 10_000 }))
    .sort((a, b) => b.accuracy - a.accuracy || a.model.localeCompare(b.model));
}

export function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? "" : String(value);
  // Neutralise spreadsheet formulas, then quote.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(records: Record_[]): string {
  const header = [
    "code", "id", "sprint", "category", "subtype_code", "subtype", "verifiability", "type", "status", "resolution",
    "question", "options", "answer", "setter", "original_image_url", "blurred_image_url", "blur_reviewed", "image_left_out", "marks", "tags",
    "check1_checker", "check1_role", "check1_blind", "check1_judgment", "check1_reason",
    "check2_checker", "check2_role", "check2_blind", "check2_judgment", "check2_reason",
    "models_answered", "models_right", "people_answered", "people_right", "model_answers", "reasoning_trace", "trace_source",
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const r of records) {
    const check = (i: number) => {
      const c = r.checks[i];
      return c ? [c.checker, c.role, c.blind_note ? `${c.blind_answer}: ${c.blind_note}` : c.blind_answer, c.judgment, c.reason] : ["", "", "", "", ""];
    };
    lines.push(
      [
        r.code, r.id, r.sprint, `${r.category.code}. ${r.category.name}`, r.subtype.code, r.subtype.name, r.verifiability,
        r.type, r.status, r.resolution, r.question, r.options.join(" | "), r.answer, r.setter,
        r.image.original_url, r.image.blurred_url ?? "", r.image.blur_reviewed ? "yes" : "no", r.image.left_out ? "yes" : "no",
        r.marks.length ? JSON.stringify(r.marks) : "",
        Object.entries(r.tags).map(([g, t]) => `${g}: ${t.join(", ")}`).join("; "),
        ...check(0), ...check(1),
        r.benchmark.models, r.benchmark.right, r.benchmark.people, r.benchmark.people_right,
        r.model_answers.map((m) => `${m.model}=${m.answer ?? "error"}${m.correct === null ? "" : m.correct ? " (✓)" : " (✗)"}`).join("; "),
        r.reasoning_trace?.text ?? "", r.reasoning_trace?.source ?? "",
      ].map(csvCell).join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}
