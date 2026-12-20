import Link from "next/link";
import { Star } from "lucide-react";
import { adminStatement, scopeRef } from "@/server/adminPages";
import { FLAG_LABEL, type FlagReason } from "@/server/engine";
import { ADMIN_PAGE_SIZE, adminListQuestionsFrom, adminListQuestionsParts } from "@/server/questions";
import { listSprintsSql, type SprintListRow } from "@/server/sprints";
import { imageSrc } from "@/server/storage";
import { taxonomySql, type Category } from "@/server/taxonomy";
import { listAnnotatorsSql, type Annotator } from "@/server/users";
import { transferQuestionsAction } from "../../actions/admin";
import { PageHeader, Reveal, StatusBadge, VBadge } from "../../ui/components";
import SubmitButton from "../../ui/SubmitButton";
import { buttonSecondary, card, input, select } from "../../ui/styles";
import ActionForm from "../ActionForm";
import SelectPage from "./SelectPage";
import StarButton from "./StarButton";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function AdminQuestionsPage({ searchParams }: PageProps<"/admin/questions">) {
  const params = await searchParams;
  const status = one(params.status);
  const subtype = one(params.subtype);
  const v = one(params.v);
  const author = one(params.author);
  const search = one(params.q);
  const starred = one(params.starred) === "1" ? "1" : "";
  const page = Math.max(1, Number(one(params.page)) || 1);

  // One statement: the admin check, the sprint scope and every read (see server/adminPages).
  const r = await adminStatement(
    {
      sprints: listSprintsSql(),
      ...adminListQuestionsParts({
      sprintId: scopeRef(params.sprint),
      status: status || undefined,
      subtypeId: Number(subtype) || undefined,
      verifiability: v || undefined,
      authorId: /^[0-9a-f-]{36}$/.test(author) ? author : undefined,
      search: search || undefined,
      starred: Boolean(starred),
      page,
    }),
      taxonomy: taxonomySql(),
      annotators: listAnnotatorsSql(),
    },
    params.sprint,
  );
  const sprints = r.rows.sprints as SprintListRow[];
  const { scopeId: sprintId, scopeValue: value } = r;
  const { rows, total } = adminListQuestionsFrom(r.rows);
  const taxonomy = r.rows.taxonomy as Category[];
  const annotators = r.rows.annotators as Annotator[];
  const pages = Math.max(1, Math.ceil(total / ADMIN_PAGE_SIZE));
  // Questions can be moved into a sprint that's being set up or written, where they're checked afresh.
  const targets = sprints.filter((s) => s.status === "setup" || s.status === "writing" || (s.status === "paused" && s.paused_from === "writing"));
  const restart = "They start over there: their checks are cleared (kept in each question's history) and they're checked again with that sprint's team.";
  const pageHref = (p: number) => `/admin/questions?${new URLSearchParams({ sprint: value, status, subtype, v, author, q: search, starred, page: String(p) })}`;

  return (
    <div className="space-y-5">
      <PageHeader title="Questions" sub={`${total} matching · flagged ones first`} />

      <form className={`${card} grid gap-2 p-4 sm:grid-cols-3 lg:grid-cols-6`}>
        <select name="sprint" defaultValue={value} className={select} aria-label="Sprint">
          {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          <option value="all">All sprints</option>
        </select>
        <select name="status" defaultValue={status} className={select} aria-label="Status">
          <option value="">Any status</option>
          {["flagged", "returned", "checking", "accepted", "written", "dropped"].map((s) => <option key={s} value={s}>{s}</option>)}
          <option value="unreviewed">written, not reviewed by you</option>
          <option value="reviewed">written, reviewed by you</option>
        </select>
        <select name="subtype" defaultValue={subtype} className={select} aria-label="Subtype">
          <option value="">Any subtype</option>
          {taxonomy.map((c) => (
            <optgroup key={c.id} label={`${c.code}. ${c.name}`}>
              {c.subtypes.map((s) => <option key={s.id} value={s.id}>{s.code} {s.name}</option>)}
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
          {annotators.map((a) => <option key={a.id} value={a.id}>{a.display_name}</option>)}
        </select>
        <div className="flex gap-2">
          <input name="q" defaultValue={search} placeholder="Code or text" className={input} />
          <label
            title="Starred only"
            className="grid shrink-0 cursor-pointer place-items-center rounded-md border border-line px-2 text-muted has-[:checked]:border-amber-500/60 has-[:checked]:bg-amber-400/10 has-[:checked]:text-amber-500"
          >
            <input type="checkbox" name="starred" value="1" defaultChecked={Boolean(starred)} className="peer sr-only" />
            <Star className="h-4 w-4 peer-checked:fill-amber-400" aria-hidden="true" />
            <span className="sr-only">Starred only</span>
          </label>
          <button type="submit" className={buttonSecondary}>Filter</button>
        </div>
      </form>

      {total > 0 && (
        <Reveal label="Move to another sprint">
          <ActionForm id="transfer" action={transferQuestionsAction} className={`${card} space-y-2 p-4`}>
            <input type="hidden" name="f_sprint" value={sprintId ?? ""} />
            <input type="hidden" name="f_status" value={status} />
            <input type="hidden" name="f_subtype" value={subtype} />
            <input type="hidden" name="f_v" value={v} />
            <input type="hidden" name="f_author" value={author} />
            <input type="hidden" name="f_q" value={search} />
            <input type="hidden" name="f_starred" value={starred} />
            <div className="flex flex-wrap items-center gap-2">
              {targets.length === 0 ? (
                <span className="text-sm text-muted">No sprint is being set up or written right now. Create one on the Sprints page first.</span>
              ) : (
                <>
                  <select name="target_sprint" required defaultValue="" className={`${select} w-auto`} aria-label="Sprint to move to">
                    <option value="" disabled>Pick a sprint…</option>
                    {targets.map((s) => (
                      <option key={s.id} value={s.id}>{s.name} ({s.status === "paused" ? "paused, writing" : s.status})</option>
                    ))}
                  </select>
                  <SubmitButton className={buttonSecondary} name="scope" value="selected" pending="Moving…" confirm={`Move the ticked questions to this sprint? ${restart}`}>
                    Move ticked
                  </SubmitButton>
                  <SubmitButton
                    className={buttonSecondary}
                    name="scope"
                    value="all"
                    pending="Moving…"
                    confirm={`Move all ${total} question${total === 1 ? "" : "s"} matching these filters, on every page? ${restart}`}
                  >
                    Move all {total} matching
                  </SubmitButton>
                  <span className="ml-auto"><SelectPage form="transfer" /></span>
                </>
              )}
            </div>
            <p className="text-xs text-muted">
              Moved questions arrive unchecked in their setter&apos;s topic there (a topic is added if the setter has none on that subtype), keep
              their codes and model answers, and leave the old sprint&apos;s model-check sample. Rejected questions stay where they are.
            </p>
          </ActionForm>
        </Reveal>
      )}

      <ul className="space-y-2">
        {rows.length === 0 && <li className={`${card} p-6 text-center text-sm text-muted`}>No questions match.</li>}
        {rows.map((q) => (
          <li key={q.id} className="relative flex items-center gap-2">
            {targets.length > 0 && (
              <input type="checkbox" name="question" value={q.id} form="transfer" aria-label={`Select ${q.code}`} className="size-4 shrink-0" />
            )}
            <Link href={`/admin/questions/${q.id}`} className={`${card} flex min-w-0 flex-1 gap-4 p-3 pr-10 transition hover:border-accent`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img loading="lazy" decoding="async" src={imageSrc(q.image, 240)} alt="" className="h-16 w-24 shrink-0 rounded object-cover" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <StatusBadge status={q.status} />
                  <VBadge v={q.verifiability} />
                  {q.status === "written" && q.admin_reviewed_at && <span className="text-emerald-700 dark:text-emerald-400">reviewed</span>}
                  <span className="font-mono text-foreground">{q.code}</span>
                  <span>· {q.author_name}</span>
                  <span>· {q.sprint_name}</span>
                  {q.checks_total > 0 && <span>· checks {q.checks_done}/{q.checks_total}</span>}
                </div>
                <p className="mt-1 truncate text-sm">{q.prompt}</p>
                {q.status === "flagged" && q.resolution && (
                  <p className="text-xs text-red-600 dark:text-red-400">
                    {FLAG_LABEL[q.resolution as FlagReason] ?? (q.resolution === "resubmitted" ? "Fixed by the setter — review it" : q.resolution)}
                  </p>
                )}
              </div>
            </Link>
            <StarButton questionId={q.id} starred={q.starred} note={q.star_note} className="absolute right-1.5 top-1.5" />
          </li>
        ))}
      </ul>

      {pages > 1 && (
        <div className="flex items-center justify-center gap-3 text-sm">
          {page > 1 && <Link href={pageHref(page - 1)} className={buttonSecondary}>Previous</Link>}
          <span className="text-muted">Page {page} of {pages}</span>
          {page < pages && <Link href={pageHref(page + 1)} className={buttonSecondary}>Next</Link>}
        </div>
      )}
    </div>
  );
}
