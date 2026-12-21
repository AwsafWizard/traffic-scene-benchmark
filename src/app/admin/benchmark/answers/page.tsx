import { Pencil } from "lucide-react";
import Link from "next/link";
import { adminStatement } from "@/server/adminPages";
import { sql } from "@/server/db";
import type { Mark } from "@/server/marks";
import { searchMatch, type Option } from "@/server/questions";
import { taxonomySql, type Category } from "@/server/taxonomy";
import { listSprintsSql, type SprintListRow } from "@/server/sprints";
import { imageSrc, type StoredImage } from "@/server/storage";
import { PageHeader, VBadge } from "../../../ui/components";
import ZoomImage from "../../../ui/ZoomImage";
import { buttonSecondary, card, input, link, select } from "../../../ui/styles";

const PAGE = 25;
const LETTERS = "ABCDE";
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
/** The question's admin page with the fix form open. */
const edit = (id: string) => `/admin/questions/${id}?fix=1`;

/** The run folders, by name. */
const SET_LABEL: Record<string, string> = { "benchmark-all": "First set", "benchmark-2": "Second set", "benchmark-3": "Third set" };
/** Which questions to show, by which models got them right. Each picks multiple-choice questions only. */
const SHOW = {
  "": { label: "All questions", where: sql`true` },
  wrong: { label: "At least one model wrong (leaves out the all-right)", where: sql`p.n_right < p.n_models` },
  all: { label: "Every model right", where: sql`p.n_right = p.n_models` },
  half: { label: "Half the models or fewer right", where: sql`p.n_right * 2 <= p.n_models` },
  none: { label: "No model right", where: sql`p.n_right = 0` },
  frontier: { label: "Both frontier models right", where: sql`p.n_frontier_right = 2` },
  notFrontier: { label: "Not both frontier models right (leaves those out)", where: sql`p.n_frontier_right < 2` },
  frontierNone: { label: "Neither frontier model right", where: sql`p.n_frontier_right = 0` },
  prop: { label: "Every proprietary model right", where: sql`p.n_prop_right = p.n_prop` },
  notProp: { label: "A proprietary model wrong (leaves the rest out)", where: sql`p.n_prop_right < p.n_prop` },
} as const;
const STATUS = { "": "Any status", accepted: "Accepted", other: "Not accepted (flagged, dropped, unchecked)" } as const;
const KIND = { "": "Multiple choice and free text", mcq: "Multiple choice", description: "Free text" } as const;
/** Which questions to show, by their reasoning trace (see question_traces). */
const TRACE = {
  "": { label: "With or without a trace", where: sql`true` },
  has: { label: "Has a trace", where: sql`t.trace is not null and t.trace <> 'UNJUSTIFIABLE'` },
  unjustifiable: { label: "Trace says UNJUSTIFIABLE", where: sql`t.trace = 'UNJUSTIFIABLE'` },
  none: { label: "No trace yet", where: sql`t.trace is null` },
} as const;
/** Shown after "Reasoning trace" for the sources worth naming; generated traces get no label. */
const TRACE_SOURCE: Record<string, string> = { sheet: " · checked sheet", admin: " · edited by the admin" };

interface Row {
  id: string;
  code: string;
  prompt: string;
  options: Option[];
  correct_option: string;
  marks: Mark[];
  verifiability: string;
  question_type: string;
  status: string;
  run: string;
  subtype: string;
  subtype_name: string;
  author_name: string;
  sprint_name: string;
  image_id: string;
  storage: StoredImage["storage"];
  storage_key: string;
  version: string | null;
  n_right: number;
  n_models: number;
  /** model id → [chosen option id or null, the model's full reply] */
  answers: Record<string, [string | null, string | null]>;
  /** The reasoning trace and where it came from, if the question has one. */
  trace: string | null;
  trace_source: string | null;
  total: number;
}

/** Every benchmark question with its image, options, correct answer and what each model chose, from model_answers. */
export default async function BenchmarkAnswersPage({ searchParams }: PageProps<"/admin/benchmark/answers">) {
  // Answers from benchmark runs (scripts/bench/import-answers.mts); this page needs only the database.
  const params = await searchParams;
  const set = /^[\w.-]{1,60}$/.test(one(params.set)) ? one(params.set) : "";
  const list = /^[a-z0-9_-]{1,60}$/.test(one(params.list)) ? one(params.list) : "";
  const inRun = set ? sql`a.run = ${set}` : sql`a.run is not null`;
  const status = (one(params.status) in STATUS ? one(params.status) : "") as keyof typeof STATUS;
  const kind = (one(params.kind) in KIND ? one(params.kind) : "") as keyof typeof KIND;
  const traceKey = (one(params.trace) in TRACE ? one(params.trace) : "") as keyof typeof TRACE;
  const showKey = (one(params.show) in SHOW ? one(params.show) : "") as keyof typeof SHOW;
  const sprint = Number(one(params.sprint)) || 0;
  const search = one(params.q).trim();
  // A whole category ("c12") or one subtype ("s34").
  const type = /^[cs]\d+$/.test(one(params.type)) ? one(params.type) : "";
  const v = ["V", "C", "I"].includes(one(params.v)) ? one(params.v) : "";
  const author = /^[0-9a-f-]{36}$/.test(one(params.author)) ? one(params.author) : "";
  const page = Math.max(1, Number(one(params.page)) || 1);
  // Everything but `show` narrows the questions and the models' scores alike; `show`
  // picks questions by those scores, so it applies to the list only.
  const typeId = Number(type.slice(1));
  const filters = sql`
    ${sprint ? sql`q.sprint_id = ${sprint}` : sql`true`}
    and ${type.startsWith("c") ? sql`q.subtype_id in (select id from subtypes where category_id = ${typeId})` : type ? sql`q.subtype_id = ${typeId}` : sql`true`}
    and ${v ? sql`q.verifiability = ${v}` : sql`true`}
    and ${author ? sql`q.author_id = ${author}::uuid` : sql`true`}
    and ${search ? searchMatch(search) : sql`true`}
    and ${status === "accepted" ? sql`q.status = 'accepted'` : status === "other" ? sql`q.status <> 'accepted'` : sql`true`}
    and ${kind ? sql`q.question_type = ${kind}` : sql`true`}
    and ${list ? sql`q.id in (select question_id from question_list_items where list = ${list})` : sql`true`}
    and ${showKey ? sql`q.question_type = 'mcq'` : sql`true`}
    and ${traceKey ? sql`q.id in (select q2.id from questions q2 left join question_traces t on t.question_id = q2.id where ${TRACE[traceKey].where})` : sql`true`}`;
  const isRight = sql`coalesce(a.chosen_option = q.correct_option, false)`;
  // The two models with the best multiple-choice accuracy over every run: "frontier" in the filters.
  const frontier = sql`(
    select a.model_id from model_answers a join questions q on q.id = a.question_id
    where a.run is not null and q.question_type = 'mcq'
    group by a.model_id order by avg(${isRight}::int) desc limit 2)`;
  // Per question: how many models (all, frontier, proprietary) got it right, and every reply.
  const p = sql`p as (
    select a.question_id as id, count(*)::int as n_models,
      count(*) filter (where ${isRight})::int as n_right,
      count(*) filter (where ${isRight} and a.model_id in ${frontier})::int as n_frontier_right,
      count(*) filter (where m.family = 'proprietary')::int as n_prop,
      count(*) filter (where ${isRight} and m.family = 'proprietary')::int as n_prop_right,
      min(a.run) as run,
      jsonb_object_agg(a.model_id::text, jsonb_build_array(a.chosen_option, a.raw_output)) as answers
    from model_answers a join questions q on q.id = a.question_id join models m on m.id = a.model_id
    where ${inRun} group by a.question_id)`;

  const { rows } = await adminStatement({
    sprints: listSprintsSql(),
    runs: sql`select run as name, count(distinct question_id)::int as n from model_answers where run is not null group by run order by min(created_at)`,
    frontier: sql`select name from models where id in ${frontier} order by name`,
    lists: sql`select l.name, l.description, count(i.question_id)::int as n from question_lists l
      left join question_list_items i on i.list = l.name group by l.name order by l.created_at`,
    taxonomy: taxonomySql(),
    // The setters with questions in this run.
    setters: sql`
      select distinct u.id, u.display_name from model_answers a join questions q on q.id = a.question_id
      join users u on u.id = q.author_id where ${inRun} order by u.display_name`,
    // Every model in the runs shown, best multiple-choice accuracy first.
    models: sql`
      select m.id, m.name from model_answers a join models m on m.id = a.model_id join questions q on q.id = a.question_id
      where ${inRun} group by m.id, m.name order by avg(${isRight}::int) filter (where q.question_type = 'mcq') desc nulls last, m.name`,
    // Each model's accuracy on exactly the multiple-choice questions the filters pick.
    scores: sql`
      with ${p}
      select a.model_id as id, count(*)::int as n, count(*) filter (where ${isRight})::int as n_right
      from p join questions q on q.id = p.id join model_answers a on a.question_id = q.id and ${inRun}
      where q.question_type = 'mcq' and ${SHOW[showKey].where} and ${filters} group by a.model_id`,
    questions: sql`
      with ${p}
      select q.id, q.code, q.prompt, q.options, q.correct_option, q.marks, q.verifiability, q.question_type, q.status, p.run,
        st.code as subtype, st.name as subtype_name, u.display_name as author_name, s.name as sprint_name,
        i.id as image_id, i.storage, i.storage_key, i.version,
        p.n_right, p.n_models, p.answers, t.trace, t.source as trace_source, count(*) over ()::int as total
      from p join questions q on q.id = p.id join subtypes st on st.id = q.subtype_id
      left join question_traces t on t.question_id = q.id
      join users u on u.id = q.author_id join sprints s on s.id = q.sprint_id join images i on i.id = q.image_id
      where ${SHOW[showKey].where} and ${filters}
      order by q.code limit ${PAGE} offset ${(page - 1) * PAGE}`,
  });
  const sprints = rows.sprints as SprintListRow[];
  const runs = rows.runs as { name: string; n: number }[];
  const lists = rows.lists as { name: string; description: string; n: number }[];
  const frontierNames = (rows.frontier as { name: string }[]).map((f) => f.name).join(" and ");
  const taxonomy = rows.taxonomy as Category[];
  const setters = rows.setters as { id: string; display_name: string }[];
  const models = rows.models as { id: number; name: string }[];
  const scores = new Map((rows.scores as { id: number; n: number; n_right: number }[]).map((r) => [r.id, r]));
  const scored = models.filter((m) => scores.has(m.id)).map((m) => ({ ...m, ...scores.get(m.id)!, acc: scores.get(m.id)!.n_right / scores.get(m.id)!.n }));
  scored.sort((a, b) => b.acc - a.acc);
  const mcqShown = scored[0]?.n ?? 0;
  const meanAcc = scored.length ? scored.reduce((a, m) => a + m.acc, 0) / scored.length : NaN;
  const questions = rows.questions as unknown as Row[];
  const total = questions[0]?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const href = (p: number) =>
    `/admin/benchmark/answers?${new URLSearchParams({ set, list, status, kind, show: showKey, trace: traceKey, sprint: sprint ? String(sprint) : "", type, v, author, q: search, page: String(p) })}`;
  const pager = pages > 1 && (
    <div className="flex items-center justify-center gap-3 text-sm">
      {page > 1 && <Link href={href(page - 1)} className={buttonSecondary}>Previous</Link>}
      <span className="text-muted">Page {page} of {pages}</span>
      {page < pages && <Link href={href(page + 1)} className={buttonSecondary}>Next</Link>}
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Benchmark answers"
        sub={
          <>
            {total.toLocaleString()} matching question{total === 1 ? "" : "s"} from {set ? SET_LABEL[set] ?? set : "every run"}, with what each of the{" "}
            {models.length} models answered. Each model saw the options shuffled; here they&apos;re in the question&apos;s own order.
            Free-text replies aren&apos;t graded yet. Frontier means the two best models: {frontierNames || "none yet"}. Status is the
            question&apos;s status now. Click a question to edit it.{" "}
            <Link href="/admin/benchmark" className={link}>Back to the results</Link>
          </>
        }
      />

      <form className={`${card} grid gap-2 p-4 sm:grid-cols-2 lg:grid-cols-4`}>
        <select name="set" defaultValue={set} className={select} aria-label="Question set">
          <option value="">Every run</option>
          {runs.map((r) => <option key={r.name} value={r.name}>{SET_LABEL[r.name] ?? r.name} ({r.n.toLocaleString()})</option>)}
        </select>
        <select name="list" defaultValue={list} className={select} aria-label="Question list">
          <option value="">Any question list</option>
          {lists.map((l) => <option key={l.name} value={l.name} title={l.description}>{l.name} ({l.n.toLocaleString()})</option>)}
        </select>
        <select name="kind" defaultValue={kind} className={select} aria-label="Multiple choice or free text">
          {Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select name="status" defaultValue={status} className={select} aria-label="Status">
          {Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select name="show" defaultValue={showKey} className={select} aria-label="Show">
          {Object.entries(SHOW).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
        </select>
        <select name="trace" defaultValue={traceKey} className={select} aria-label="Reasoning trace">
          {Object.entries(TRACE).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
        </select>
        <select name="sprint" defaultValue={sprint || ""} className={select} aria-label="Sprint">
          <option value="">All sprints</option>
          {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select name="type" defaultValue={type} className={select} aria-label="Question type">
          <option value="">Any question type</option>
          {taxonomy.map((c) => (
            <optgroup key={c.id} label={`${c.code}. ${c.name}`}>
              <option value={`c${c.id}`}>All of {c.code}. {c.name}</option>
              {c.subtypes.map((st) => <option key={st.id} value={`s${st.id}`}>{st.code} {st.name}</option>)}
            </optgroup>
          ))}
        </select>
        <select name="v" defaultValue={v} className={select} aria-label="Verifiability">
          <option value="">V, C and I</option>
          <option value="V">V only</option>
          <option value="C">C only</option>
          <option value="I">I only</option>
        </select>
        <select name="author" defaultValue={author} className={select} aria-label="Setter">
          <option value="">Any setter</option>
          {setters.map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}
        </select>
        <input name="q" defaultValue={search} placeholder="Code or text" className={input} aria-label="Search" />
        <button type="submit" className={buttonSecondary}>Filter</button>
      </form>
      {lists.find((l) => l.name === list) && (
        <p className="text-sm text-muted">
          <span className="font-medium">{list}:</span> {lists.find((l) => l.name === list)!.description}
        </p>
      )}

      {mcqShown > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs text-muted">
            Accuracy on the {mcqShown.toLocaleString()} multiple-choice question{mcqShown === 1 ? "" : "s"} these filters pick
            (models&apos; mean <b className="tabular-nums text-foreground">{(meanAcc * 100).toFixed(1)}%</b>). Pick a filter that leaves
            questions out to see what the rest would score.
          </p>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {scored.map((m) => (
              <span key={m.id} className="rounded-full border border-line px-2 py-0.5" title={`${m.n_right} of ${m.n} right`}>
                {m.name} <b className="tabular-nums">{(m.acc * 100).toFixed(1)}%</b>
              </span>
            ))}
          </div>
        </div>
      )}

      {pager}

      {questions.length === 0 && (
        <p className={`${card} p-6 text-center text-sm text-muted`}>
          {runs.length === 0 ? "No answers from a benchmark run are in the database yet." : "No questions match."}
        </p>
      )}

      {questions.map((q) => {
        // A model with no answer here was not run on this question; it is neither right, wrong nor "no option".
        const ranOn = models.filter((m) => q.answers[m.id] !== undefined);
        const pickedBy = (id: string | null) => ranOn.filter((m) => q.answers[m.id][0] === id);
        const correctText = q.options.find((o) => o.id === q.correct_option)?.text ?? "";
        const free = q.question_type === "description";
        const noAnswer = free ? [] : pickedBy(null);
        const src = imageSrc({ id: q.image_id, storage: q.storage, storage_key: q.storage_key, version: q.version }, 1200);
        return (
          <article key={q.id} className={`${card} grid gap-5 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]`}>
            <ZoomImage
              src={src}
              alt={`Traffic scene for ${q.code}`}
              marks={q.marks}
              caption={<>{q.prompt} <span className="text-emerald-300">{free ? "Reference" : "Correct"}: {correctText}</span></>}
            />

            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <Link href={edit(q.id)} className={`${link} font-mono`} title="Open to edit">{q.code}</Link>
                <VBadge v={q.verifiability} />
                <span>{q.author_name} · {q.sprint_name} · {SET_LABEL[q.run] ?? q.run}</span>
                {q.status !== "accepted" && (
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-medium text-amber-700 dark:text-amber-300">{q.status}</span>
                )}
                {free ? (
                  <span className="ml-auto rounded-full bg-sky-500/15 px-2 py-0.5 font-medium text-sky-700 dark:text-sky-300">free text, not graded</span>
                ) : (
                <span
                  className={`ml-auto rounded-full px-2 py-0.5 font-medium tabular-nums ${
                    q.n_right === q.n_models ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : q.n_right * 2 <= q.n_models ? "bg-red-500/15 text-red-700 dark:text-red-300"
                    : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  }`}
                >
                  {q.n_right}/{q.n_models} models right
                </span>
                )}
              </div>
              <p className="-mt-2 text-xs text-muted">{q.subtype} {q.subtype_name}</p>

              <div className="flex items-start gap-3">
                <Link href={edit(q.id)} className="flex-1 text-base hover:text-accent hover:underline" title="Open to edit">
                  {q.prompt}
                </Link>
                <Link href={edit(q.id)} className={`${buttonSecondary} shrink-0`}>
                  <Pencil className="h-4 w-4" aria-hidden="true" /> Edit
                </Link>
              </div>

              {free ? (
                <p className="rounded-md border border-emerald-500/50 bg-emerald-500/10 px-3 py-2 text-sm">
                  <span className="mr-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">Setter&apos;s reference answer</span>
                  {correctText}
                </p>
              ) : (
              <ol className="space-y-1.5">
                {q.options.map((o, i) => {
                  const right = o.id === q.correct_option;
                  const by = pickedBy(o.id);
                  return (
                    <li key={o.id} className={`rounded-md border px-3 py-2 text-sm ${right ? "border-emerald-500/50 bg-emerald-500/10" : "border-line"}`}>
                      <div>
                        <span className="mr-2 text-muted">{LETTERS[i]}</span>
                        {o.text}
                        {right && <span className="ml-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">correct answer</span>}
                      </div>
                      {by.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {by.map((m) => (
                            <span
                              key={m.id}
                              className={`rounded px-1.5 py-0.5 text-xs ${
                                right ? "bg-emerald-600/15 text-emerald-800 dark:text-emerald-300" : "bg-red-500/15 text-red-700 dark:text-red-300"
                              }`}
                            >
                              {m.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
              )}
              {noAnswer.length > 0 && (
                <p className="text-xs text-muted">No option found in the reply: {noAnswer.map((m) => m.name).join(", ")}</p>
              )}

              {q.trace === "UNJUSTIFIABLE" ? (
                <div className="rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">
                  <div className="text-xs font-medium text-amber-700 dark:text-amber-300">
                    Reasoning trace: UNJUSTIFIABLE<span className="font-normal text-muted">{TRACE_SOURCE[q.trace_source ?? ""] ?? ""}</span>
                  </div>
                  The image may not support this answer. Worth checking the question.
                </div>
              ) : q.trace ? (
                <div className="rounded-md border border-line bg-background px-3 py-2 text-sm">
                  <div className="text-xs font-medium text-muted">
                    Reasoning trace<span className="font-normal">{TRACE_SOURCE[q.trace_source ?? ""] ?? ""}</span>
                  </div>
                  {q.trace}
                </div>
              ) : null}

              <details className="text-sm" open={free}>
                <summary className="cursor-pointer text-xs text-accent">Each model&apos;s full reply</summary>
                <table className="mt-2 w-full text-xs">
                  <tbody>
                    {ranOn.map((m) => {
                      const [chosen, reply] = q.answers[m.id];
                      const i = q.options.findIndex((o) => o.id === chosen);
                      return (
                        <tr key={m.id} className="border-t border-line align-top">
                          <td className="py-1 pr-3 font-medium whitespace-nowrap">{m.name}</td>
                          <td className="py-1 pr-3">
                            <pre className="whitespace-pre-wrap font-sans">{reply ?? "—"}</pre>
                          </td>
                          {!free && (
                            <td className={`py-1 whitespace-nowrap ${chosen === q.correct_option ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                              {i >= 0 ? `${LETTERS[i]}. ${q.options[i].text}` : "no option"}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {!free && <p className="mt-1 text-xs text-muted">The reply&apos;s letter is from the model&apos;s shuffled order; the last column is the option it means.</p>}
              </details>
            </div>
          </article>
        );
      })}

      {pager}
    </div>
  );
}
