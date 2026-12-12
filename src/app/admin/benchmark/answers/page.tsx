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

/** Which questions to show, by how many models got them right. */
const SHOW = {
  "": { label: "All questions", where: sql`true` },
  wrong: { label: "At least one model wrong", where: sql`p.n_right < p.n_models` },
  half: { label: "Half the models or fewer right", where: sql`p.n_right * 2 <= p.n_models` },
  none: { label: "No model right", where: sql`p.n_right = 0` },
  all: { label: "Every model right", where: sql`p.n_right = p.n_models` },
} as const;

interface Row {
  id: string;
  code: string;
  prompt: string;
  options: Option[];
  correct_option: string;
  marks: Mark[];
  verifiability: string;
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
  total: number;
}

/** Every benchmark question with its image, options, correct answer and what each model chose, from model_answers. */
export default async function BenchmarkAnswersPage({ searchParams }: PageProps<"/admin/benchmark/answers">) {
  // The most recently imported run (scripts/bench/import-answers.mts); this page needs only the database.
  const run = sql`(select run from model_answers where run is not null order by created_at desc limit 1)`;
  const params = await searchParams;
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
    and ${search ? searchMatch(search) : sql`true`}`;

  const { rows } = await adminStatement({
    sprints: listSprintsSql(),
    run: sql`select ${run} as name`,
    taxonomy: taxonomySql(),
    // The setters with questions in this run.
    setters: sql`
      select distinct u.id, u.display_name from model_answers a join questions q on q.id = a.question_id
      join users u on u.id = q.author_id where a.run = ${run} order by u.display_name`,
    models: sql`
      select m.id, m.name, count(*)::int as n, count(*) filter (where a.chosen_option = q.correct_option)::int as n_right
      from model_answers a join models m on m.id = a.model_id join questions q on q.id = a.question_id
      where a.run = ${run} and ${filters} group by m.id, m.name order by n_right desc, m.name`,
    questions: sql`
      with p as (
        select a.question_id as id, count(*)::int as n_models,
          count(*) filter (where a.chosen_option = q.correct_option)::int as n_right,
          jsonb_object_agg(a.model_id::text, jsonb_build_array(a.chosen_option, a.raw_output)) as answers
        from model_answers a join questions q on q.id = a.question_id
        where a.run = ${run} group by a.question_id
      )
      select q.id, q.code, q.prompt, q.options, q.correct_option, q.marks, q.verifiability,
        st.code as subtype, st.name as subtype_name, u.display_name as author_name, s.name as sprint_name,
        i.id as image_id, i.storage, i.storage_key, i.version,
        p.n_right, p.n_models, p.answers, count(*) over ()::int as total
      from p join questions q on q.id = p.id join subtypes st on st.id = q.subtype_id
      join users u on u.id = q.author_id join sprints s on s.id = q.sprint_id join images i on i.id = q.image_id
      where ${SHOW[showKey].where} and ${filters}
      order by q.code limit ${PAGE} offset ${(page - 1) * PAGE}`,
  });
  const sprints = rows.sprints as SprintListRow[];
  const runName = (rows.run[0]?.name as string | null) ?? "";
  const taxonomy = rows.taxonomy as Category[];
  const setters = rows.setters as { id: string; display_name: string }[];
  const models = rows.models as { id: number; name: string; n: number; n_right: number }[];
  const questions = rows.questions as unknown as Row[];
  const total = questions[0]?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const href = (p: number) =>
    `/admin/benchmark/answers?${new URLSearchParams({ show: showKey, sprint: sprint ? String(sprint) : "", type, v, author, q: search, page: String(p) })}`;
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
            {total.toLocaleString()} matching question{total === 1 ? "" : "s"} from the {runName} run, with the option each of the {models.length}{" "}
            models chose. Each model saw the options shuffled; here they&apos;re in the question&apos;s own order. Click a question to edit it.{" "}
            <Link href="/admin/benchmark" className={link}>Back to the results</Link>
          </>
        }
      />

      <form className={`${card} grid gap-2 p-4 sm:grid-cols-2 lg:grid-cols-4`}>
        <select name="show" defaultValue={showKey} className={select} aria-label="Show">
          {Object.entries(SHOW).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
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

      <div className="flex flex-wrap gap-1.5 text-xs">
        {models.map((m) => (
          <span key={m.id} className="rounded-full border border-line px-2 py-0.5" title={`${m.n_right} of ${m.n} right`}>
            {m.name} <b className="tabular-nums">{((m.n_right / m.n) * 100).toFixed(1)}%</b>
          </span>
        ))}
      </div>

      {pager}

      {questions.length === 0 && (
        <p className={`${card} p-6 text-center text-sm text-muted`}>
          {!runName ? "No answers from a benchmark run are in the database yet." : "No questions match."}
        </p>
      )}

      {questions.map((q) => {
        const pickedBy = (id: string | null) => models.filter((m) => (q.answers[m.id]?.[0] ?? null) === id);
        const correctText = q.options.find((o) => o.id === q.correct_option)?.text ?? "";
        const noAnswer = pickedBy(null);
        const src = imageSrc({ id: q.image_id, storage: q.storage, storage_key: q.storage_key, version: q.version }, 1200);
        return (
          <article key={q.id} className={`${card} grid gap-5 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]`}>
            <ZoomImage
              src={src}
              alt={`Traffic scene for ${q.code}`}
              marks={q.marks}
              caption={<>{q.prompt} <span className="text-emerald-300">Correct: {correctText}</span></>}
            />

            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <Link href={edit(q.id)} className={`${link} font-mono`} title="Open to edit">{q.code}</Link>
                <VBadge v={q.verifiability} />
                <span>{q.author_name} · {q.sprint_name}</span>
                <span
                  className={`ml-auto rounded-full px-2 py-0.5 font-medium tabular-nums ${
                    q.n_right === q.n_models ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : q.n_right * 2 <= q.n_models ? "bg-red-500/15 text-red-700 dark:text-red-300"
                    : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  }`}
                >
                  {q.n_right}/{q.n_models} models right
                </span>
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
              {noAnswer.length > 0 && (
                <p className="text-xs text-muted">No option found in the reply: {noAnswer.map((m) => m.name).join(", ")}</p>
              )}

              <details className="text-sm">
                <summary className="cursor-pointer text-xs text-accent">Each model&apos;s full reply</summary>
                <table className="mt-2 w-full text-xs">
                  <tbody>
                    {models.map((m) => {
                      const [chosen, reply] = q.answers[m.id] ?? [null, null];
                      const i = q.options.findIndex((o) => o.id === chosen);
                      return (
                        <tr key={m.id} className="border-t border-line align-top">
                          <td className="py-1 pr-3 font-medium whitespace-nowrap">{m.name}</td>
                          <td className="py-1 pr-3">
                            <pre className="whitespace-pre-wrap font-sans">{reply ?? "—"}</pre>
                          </td>
                          <td className={`py-1 whitespace-nowrap ${chosen === q.correct_option ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                            {i >= 0 ? `${LETTERS[i]}. ${q.options[i].text}` : "no option"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="mt-1 text-xs text-muted">The reply&apos;s letter is from the model&apos;s shuffled order; the last column is the option it means.</p>
              </details>
            </div>
          </article>
        );
      })}

      {pager}
    </div>
  );
}
