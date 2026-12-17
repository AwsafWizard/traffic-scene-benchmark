import "server-only";
import { audit } from "./audit";
import type { Fragment } from "postgres";
import { meSql, type Who } from "./auth";
import { sql, type Tx } from "./db";
import { optionOrder, type QuestionType, type Verifiability } from "./engine";
import { parseMarks, type Mark } from "./marks";
import { oneStatement, type Row } from "./one";
import { liveSprint, setterStageSql, sprintAssignments, type Assignment, type Result } from "./sprints";
import type { StoredImage } from "./storage";

export type Option = {
  id: string;
  text: string;
};

const OPTION_IDS = ["a", "b", "c", "d", "e"];
/** A true/false question's options, always in this order. */
export const TRUE_FALSE = ["True", "False"];
const MAX_ANSWER = 1000;
const fail = (error: string): Result => ({ ok: false, error });

export interface QuestionInput {
  subtypeId: number;
  imageId: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  /** Boxes and pen strokes drawn on the image; checked with parseMarks before saving. */
  marks?: unknown;
}

/**
 * The rules for a question's content, shared by writing, editing and admin fixes.
 * A true/false question always has the options True and False; a description
 * question keeps the setter's written answer as its one option.
 */
export function validateQuestionContent(
  input: Pick<QuestionInput, "prompt" | "options" | "correctIndex">,
  type: QuestionType = "mcq",
):
  | { ok: true; prompt: string; options: Option[]; correct: string }
  | { ok: false; error: string } {
  const prompt = input.prompt.trim();
  if (!prompt) return { ok: false, error: type === "true_false" ? "Write the statement." : "Write the question." };
  if (prompt.length > 2000) return { ok: false, error: "Keep the question under 2,000 characters." };
  if (type === "true_false") {
    if (input.correctIndex !== 0 && input.correctIndex !== 1) return { ok: false, error: "Mark whether it's true or false." };
    const options = TRUE_FALSE.map((text, i) => ({ id: OPTION_IDS[i], text }));
    return { ok: true, prompt, options, correct: options[input.correctIndex].id };
  }
  if (type === "description") {
    const answer = (input.options[0] ?? "").trim();
    if (!answer) return { ok: false, error: "Write the answer." };
    if (answer.length > MAX_ANSWER) return { ok: false, error: "Keep the answer under 1,000 characters." };
    return { ok: true, prompt, options: [{ id: OPTION_IDS[0], text: answer }], correct: OPTION_IDS[0] };
  }
  const texts = input.options.map((o) => o.trim());
  if (texts.some((t) => !t)) return { ok: false, error: "Fill in every option, or remove the empty ones." };
  if (texts.length < 2 || texts.length > 5) return { ok: false, error: "Give 2 to 5 options." };
  if (texts.some((t) => t.length > 300)) return { ok: false, error: "Keep each option under 300 characters." };
  if (new Set(texts.map((t) => t.toLowerCase())).size !== texts.length) return { ok: false, error: "Two options are the same." };
  if (!Number.isInteger(input.correctIndex) || input.correctIndex < 0 || input.correctIndex >= texts.length) {
    return { ok: false, error: "Mark which option is correct." };
  }
  const options = texts.map((text, i) => ({ id: OPTION_IDS[i], text }));
  return { ok: true, prompt, options, correct: options[input.correctIndex].id };
}

export interface TopicSubtype {
  id: number;
  code: string;
  name: string;
  verifiability: Verifiability;
  question_type: QuestionType;
}

/** The live sprint's topics for one annotator, with the subtypes each allows. */
export async function myTopics(userId: string) {
  const sprint = await liveSprint();
  if (!sprint) return { sprint: null, topics: [] as (Assignment & { subtypes: TopicSubtype[] })[] };
  // Both at once: the subtypes query finds this person's categories itself rather than
  // waiting for the assignments, saving a database round trip on the home and write pages.
  const [assignments, all] = await Promise.all([
    sprintAssignments(sprint.id, userId),
    sql<(TopicSubtype & { category_id: number })[]>`
      select id, code, name, verifiability, question_type, category_id from subtypes
      where active and not system order by sort, code`,
  ]);
  const topics = assignments.map((a) => ({
    ...a,
    subtypes: all.filter((s) =>
      a.subtype_id ? s.id === a.subtype_id : a.category_id ? s.category_id === a.category_id : s.question_type !== "description"),
  }));
  return { sprint, topics };
}

const QUESTION_TYPES: QuestionType[] = ["mcq", "true_false", "description"];

/**
 * Whether subtype `st` can be written on under topic `a`: in its type, or its subtype;
 * an expert's open topic (no type) takes any subtype but descriptions and the system one.
 */
const fitsTopicSql = (): Fragment => sql`(case when a.category_id is null
    then st.question_type <> 'description' and not st.system
    else st.category_id = a.category_id and (a.subtype_id is null or st.id = a.subtype_id) end)`;

export async function createQuestion(who: Who, assignmentId: number, input: QuestionInput): Promise<Result & { id?: string }> {
  // The subtype, read in the same statement, decides the question's type. So the
  // content is validated for every type up front and the statement inserts the
  // matching one: checks and insert in a single round trip.
  const contents = Object.fromEntries(QUESTION_TYPES.map((t) => [t, validateQuestionContent(input, t)]));
  const valid = Object.fromEntries(
    Object.entries(contents).flatMap(([t, c]) => (c.ok ? [[t, { prompt: c.prompt, options: c.options, correct: c.correct }]] : [])),
  );
  // Marks don't depend on anything in the database, so they're checked before it.
  const marks = parseMarks(input.marks);
  if (!marks.ok) return marks;
  const [ctx] = await sql<{
    authed: boolean; sprint_status: string | null; assigned: boolean; full: number | null; verifiability: Verifiability | null;
    question_type: QuestionType | null; own_image: boolean; missing: string[]; id: string | null;
  }[]>`
    with me as (${meSql(who)}),
    ctx as (
      select (select id from me where role = 'annotator') as me_id, s.id as sprint_id, ${setterStageSql()} as sprint_status, a.id is not null as assigned,
        -- An expert's open topic holds no more than the sprint's quota: the quota when it's full.
        case when a.category_id is null and (select count(*) from questions x where x.assignment_id = a.id and x.status <> 'dropped') >= a.target
             then a.target end as full,
        st.verifiability, st.question_type,
        exists (select 1 from images where id = ${input.imageId}
                and uploader_id = (select id from me where role = 'annotator')) as own_image,
        array(select g.name from tag_groups g
              where g.required and g.active and not exists (
                select 1 from image_tags it join tags t on t.id = it.tag_id
                where it.image_id = ${input.imageId} and t.group_id = g.id)
              order by g.sort) as missing
      from (select 1) one
      left join sprints s on s.status in ('writing', 'verifying')
      left join assignments a on a.id = ${assignmentId} and a.annotator_id = (select id from me where role = 'annotator')
        and a.sprint_id = s.id
      left join subtypes st on st.id = ${input.subtypeId} and st.active and ${fitsTopicSql()}
      limit 1
    ),
    ins as (
      insert into questions (sprint_id, assignment_id, author_id, image_id, subtype_id, verifiability, question_type,
                             prompt, options, correct_option, marks)
      select ctx.sprint_id, ${assignmentId}, ctx.me_id, ${input.imageId}, ${input.subtypeId}, ctx.verifiability,
        ctx.question_type, v.c->>'prompt', v.c->'options', v.c->>'correct', ${sql.json(marks.marks)}
      from ctx cross join lateral (select (${sql.json(valid)}::jsonb) -> ctx.question_type::text as c) v
      where ctx.me_id is not null and ctx.sprint_status = 'writing' and ctx.assigned and ctx.full is null and ctx.question_type is not null and ctx.own_image
        and cardinality(ctx.missing) = 0 and v.c is not null
      returning id
    )
    select ctx.me_id is not null as authed, ctx.sprint_status, ctx.assigned, ctx.full, ctx.verifiability, ctx.question_type, ctx.own_image, ctx.missing,
      (select id from ins) as id
    from ctx`;
  // Reported in the same order as the checks the insert made.
  if (!ctx.authed) return fail("Your session has ended. Sign in again.");
  if (ctx.sprint_status !== "writing") return fail("Writing is closed right now.");
  if (!ctx.assigned) return fail("That topic isn't assigned to you.");
  if (ctx.full !== null) return fail(`You've written all ${ctx.full} of your questions. Edit one, or ask the admin to reject one to free its place.`);
  if (!ctx.question_type || !ctx.verifiability) return fail("Pick a subtype from your topic.");
  const content = contents[ctx.question_type];
  if (!content.ok) return content;
  if (!ctx.own_image) return fail("Pick one of your images.");
  if (ctx.missing.length) return fail(`Tag the image first: ${ctx.missing.join(", ")}.`);
  if (!ctx.id) return fail("Couldn't save. Try again.");
  return { ok: true, id: ctx.id };
}

/**
 * The setter editing their own question: freely while the sprint is still being
 * written, after the admin sent it back or dropped it, and while it's being
 * checked or flagged (saving then sends it back for checking). Never once
 * accepted, and not while the sprint is paused.
 */
export function setterCanEdit(status: string, sprintStatus: string): boolean {
  if (sprintStatus === "paused") return false;
  return (status === "written" && sprintStatus === "writing") || ["returned", "dropped", "checking", "flagged"].includes(status);
}

/** Editing one of these resubmits it in the same step: checking starts over. */
export function editRestartsChecking(status: string): boolean {
  return status === "checking" || status === "flagged";
}

export async function updateQuestion(
  who: Who,
  questionId: string,
  input: QuestionInput,
): Promise<Result & { rechecking?: boolean }> {
  // The session, the question, its chosen subtype and the image, in one statement.
  const [q] = await sql<{
    me_id: string; status: string | null; sprint_status: string; verifiability: Verifiability | null;
    question_type: QuestionType | null; own_image: boolean;
  }[]>`
    with me as (${meSql(who)})
    select me.id as me_id, q.status, ${setterStageSql()} as sprint_status, st.verifiability, st.question_type,
      exists (select 1 from images where id = ${input.imageId} and uploader_id = me.id) as own_image
    from me
    left join questions q on q.id = ${questionId} and q.author_id = me.id
    left join sprints s on s.id = q.sprint_id left join assignments a on a.id = q.assignment_id
    left join subtypes st on st.id = ${input.subtypeId} and ${fitsTopicSql()}
    where me.role = 'annotator'`;
  if (!q) return fail("Your session has ended. Sign in again.");
  if (!q.status) return fail("Question not found.");
  const userId = q.me_id;
  if (!setterCanEdit(q.status, q.sprint_status)) return fail("This question can't be edited any more.");
  if (!q.verifiability || !q.question_type) return fail("Pick a subtype from your topic.");
  const subtype = { verifiability: q.verifiability, question_type: q.question_type };
  // The form is laid out for the subtype's type, so saving gives the question that type.
  const content = validateQuestionContent(input, subtype.question_type);
  if (!content.ok) return content;
  const marks = parseMarks(input.marks);
  if (!marks.ok) return marks;
  if (!q.own_image) return fail("Pick one of your images.");

  // Not being checked (still written, or sent back): one guarded statement does it,
  // provided nothing changed since the read. If something did (checking just
  // started, say), the careful path below takes over.
  if (!editRestartsChecking(q.status)) {
    const [done] = await sql<{ n: number }[]>`
      with upd as (
        update questions set subtype_id = ${input.subtypeId}, image_id = ${input.imageId},
          prompt = ${content.prompt}, options = ${sql.json(content.options)}, correct_option = ${content.correct},
          question_type = ${subtype.question_type}, marks = ${sql.json(marks.marks)},
          verifiability = case when status = 'written' then ${subtype.verifiability} else verifiability end,
          -- The admin reviewed the old version; they review the new one again.
          admin_reviewed_at = null,
          updated_at = now()
        where id = ${questionId} and author_id = ${userId} and status = ${q.status}
          and exists (select 1 from sprints s where s.id = questions.sprint_id and ${setterStageSql()} = ${q.sprint_status})
        returning id
      ),
      cleared as (delete from admin_answers where question_id = ${questionId} and exists (select 1 from upd))
      select count(*)::int as n from upd`;
    if (done.n) return { ok: true };
  }

  return sql.begin(async (tx) => {
    // Locked so a checker answering at this moment goes either before the edit or not at all.
    const [now] = await tx<{ status: string; sprint_status: string; prompt: string; options: Option[]; correct_option: string; marks: Mark[] }[]>`
      select q.status, ${setterStageSql()} as sprint_status, q.prompt, q.options, q.correct_option, q.marks
      from questions q join sprints s on s.id = q.sprint_id where q.id = ${questionId} for update of q`;
    if (!setterCanEdit(now.status, now.sprint_status)) return fail("This question can't be edited any more.");

    // A question that has been checked keeps the verifiability it was checked under.
    await tx`update questions set subtype_id = ${input.subtypeId}, image_id = ${input.imageId},
               prompt = ${content.prompt}, options = ${tx.json(content.options)}, correct_option = ${content.correct},
               question_type = ${subtype.question_type}, marks = ${tx.json(marks.marks)},
               verifiability = case when status = 'written' then ${subtype.verifiability} else verifiability end,
               updated_at = now()
             where id = ${questionId}`;
    // The admin answered and reviewed the old version; they answer the new one blind again.
    await tx`delete from admin_answers where question_id = ${questionId}`;
    await tx`update questions set admin_reviewed_at = null where id = ${questionId}`;
    if (!editRestartsChecking(now.status)) return { ok: true };
    const rechecking = await restartChecking(tx, questionId, now.sprint_status === "verifying");
    await audit(userId, "question.edit_resubmit", questionId, {
      before: { status: now.status, prompt: now.prompt, options: now.options, correct: now.correct_option, marks: now.marks },
      ...rechecking.removed,
    }, tx);
    return { ok: true, rechecking: rechecking.again };
  });
}

/**
 * After the setter edits a question that was being checked or was flagged: the
 * question's checkers answer it again from scratch, on new tasks (so a page still open
 * on the old version can't answer the new one). Earlier checker and model
 * answers were about the old wording, so they're removed here and returned for
 * the audit log. If verification is over, the admin reviews it instead.
 */
async function restartChecking(tx: Tx, questionId: string, verifying: boolean) {
  const checks = await tx<{ checker_id: string; role: string | null; blind_choice: string | null; blind_note: string | null; judgment: string | null; judgment_reason: string | null; odd_one: string | null }[]>`
    delete from checks where question_id = ${questionId}
    returning checker_id, role, blind_choice, blind_note, judgment, judgment_reason, odd_one`;
  const models = await tx<{ model_id: number; chosen_option: string | null }[]>`
    delete from model_answers where question_id = ${questionId} returning model_id, chosen_option`;
  const removed = { old_checks: checks, old_model_answers: models };
  if (!verifying || checks.length === 0) {
    await tx`update questions set status = 'flagged', resolution = 'resubmitted', updated_at = now() where id = ${questionId}`;
    return { again: false, removed };
  }
  const [q] = await tx<{ options: Option[]; question_type: QuestionType }[]>`
    select options, question_type from questions where id = ${questionId}`;
  // A checker the admin has since swapped out of the question hands over to
  // whoever replaced them.
  const slots = (await tx<{ checker_id: string }[]>`
    select checker_id from question_checkers where question_id = ${questionId} order by slot`).map((s) => s.checker_id);
  const spare = slots.filter((id) => !checks.some((c) => c.checker_id === id));
  const rows = checks.map((c) => ({
    question_id: questionId,
    checker_id: slots.includes(c.checker_id) ? c.checker_id : (spare.shift() ?? c.checker_id),
    // I roles go to whoever answers first, as before.
    role: c.role === "v" || c.role === "c" ? c.role : null,
    option_order: optionOrder(q.question_type, q.options),
  }));
  await tx`insert into checks (question_id, checker_id, role, option_order)
           select question_id, checker_id, role, option_order
           from jsonb_to_recordset(${tx.json(rows)}) as r(question_id uuid, checker_id uuid, role text, option_order jsonb)`;
  await tx`update questions set status = 'checking', resolution = null, updated_at = now() where id = ${questionId}`;
  return { again: true, removed };
}

export async function deleteQuestion(userId: string, questionId: string): Promise<Result> {
  const [q] = await sql<{ status: string; sprint_status: string }[]>`
    select q.status, ${setterStageSql()} as sprint_status from questions q join sprints s on s.id = q.sprint_id
    where q.id = ${questionId} and q.author_id = ${userId}`;
  if (!q || q.status !== "written" || q.sprint_status !== "writing") return fail("Only questions not yet sent for checking can be deleted.");
  await sql`delete from questions where id = ${questionId}`;
  return { ok: true };
}

/**
 * The admin removing a question for good, at any stage. Its checks, model answers
 * and model-sample entry go with it; the image stays with its uploader. The audit
 * log keeps a copy of what was deleted. Its code is never reused.
 */
export async function adminDeleteQuestion(adminId: string, questionId: string): Promise<Result & { code?: string }> {
  return sql.begin(async (tx) => {
    const [q] = await tx<{ code: string; status: string; author_id: string; sprint_id: number; subtype_id: number; image_id: string; prompt: string; options: Option[]; correct_option: string; checks: number; model_answers: number }[]>`
      select q.code, q.status, q.author_id, q.sprint_id, q.subtype_id, q.image_id, q.prompt, q.options, q.correct_option,
        (select count(*)::int from checks c where c.question_id = q.id) as checks,
        (select count(*)::int from model_answers m where m.question_id = q.id) as model_answers
      from questions q where q.id = ${questionId} for update`;
    if (!q) return fail("Question not found.");
    await tx`delete from questions where id = ${questionId}`;
    await audit(adminId, "question.delete", questionId, q, tx);
    return { ok: true, code: q.code };
  });
}

/** A setter sending a returned or dropped question back to the admin after fixing it. */
export async function resubmitQuestion(userId: string, questionId: string): Promise<Result> {
  const [q] = await sql`select 1 from questions where id = ${questionId} and author_id = ${userId} and status in ('returned', 'dropped')`;
  if (!q) return fail("Only a question the admin sent back or dropped can be resubmitted.");
  await sql`update questions set status = 'flagged', resolution = 'resubmitted', updated_at = now() where id = ${questionId}`;
  return { ok: true };
}

export interface MyQuestion {
  id: string;
  code: string;
  prompt: string;
  status: string;
  admin_note: string | null;
  subtype_code: string;
  subtype_name: string;
  verifiability: Verifiability;
  sprint_name: string;
  sprint_status: string;
  created_at: Date;
  image: StoredImage;
}

export async function listMyQuestions(userId: string): Promise<MyQuestion[]> {
  const rows = await sql`
    select q.id, q.code, q.prompt, q.status, q.admin_note, st.code as subtype_code, st.name as subtype_name,
      q.verifiability, s.name as sprint_name, ${setterStageSql()} as sprint_status, q.created_at,
      i.id as image_id, i.storage, i.storage_key, i.version
    from questions q join subtypes st on st.id = q.subtype_id join sprints s on s.id = q.sprint_id
    join images i on i.id = q.image_id
    where q.author_id = ${userId} order by q.created_at desc`;
  return rows.map((r) => ({
    ...(r as unknown as MyQuestion),
    image: { id: r.image_id, storage: r.storage, storage_key: r.storage_key, version: r.version },
  }));
}

export interface QuestionRecord {
  id: string;
  code: string;
  sprint_id: number;
  assignment_id: number;
  author_id: string;
  subtype_id: number;
  verifiability: Verifiability;
  question_type: QuestionType;
  prompt: string;
  options: Option[];
  correct_option: string;
  status: string;
  resolution: string | null;
  admin_note: string | null;
  /** When the admin reviewed it before checking (Accept on a written question). */
  admin_reviewed_at: Date | null;
  marks: Mark[];
  created_at: Date;
  updated_at: Date;
  image: StoredImage;
}

export async function getQuestion(id: string): Promise<QuestionRecord | null> {
  const [r] = await sql`
    select q.*, i.storage, i.storage_key, i.version from questions q join images i on i.id = q.image_id
    where q.id = ${id}`;
  if (!r) return null;
  return { ...(r as unknown as QuestionRecord), image: { id: r.image_id, storage: r.storage, storage_key: r.storage_key, version: r.version } };
}

// The admin's stars ------------------------------------------------------------------

const MAX_STAR_NOTE = 2000;

/**
 * Stars or unstars a question and sets the admin's private note on it. Neither is
 * ever shown to annotators. Clearing both removes the row.
 */
export async function saveQuestionStar(questionId: string, starred: boolean, note: string): Promise<Result> {
  if (!/^[0-9a-f-]{36}$/.test(questionId)) return { ok: false, error: "No such question." };
  const text = note.trim().slice(0, MAX_STAR_NOTE) || null;
  if (!starred && !text) {
    await sql`delete from question_stars where question_id = ${questionId}`;
    return { ok: true };
  }
  const saved = await sql`
    insert into question_stars (question_id, starred, note)
    select id, ${starred}, ${text} from questions where id = ${questionId}
    on conflict (question_id) do update set starred = excluded.starred, note = excluded.note, updated_at = now()
    returning question_id`;
  return saved.length ? { ok: true } : { ok: false, error: "That question no longer exists." };
}

// Images --------------------------------------------------------------------------------

export interface MyImage extends StoredImage {
  created_at: Date;
  source_video: string | null;
  source_time: number | null;
  tag_ids: number[];
  questions: number;
}

export async function listMyImages(userId: string): Promise<MyImage[]> {
  return sql<MyImage[]>`
    select i.id, i.storage, i.storage_key, i.version, i.created_at, i.source_video, i.source_time,
      coalesce(array_agg(distinct it.tag_id) filter (where it.tag_id is not null), '{}') as tag_ids,
      (select count(*)::int from questions q where q.image_id = i.id) as questions
    from images i left join image_tags it on it.image_id = i.id
    where i.uploader_id = ${userId}
    group by i.id order by i.created_at desc`;
}

export async function setImageTags(who: Who, imageId: string, tagIds: number[]): Promise<Result> {
  // Runs on every tag click, so one statement does it all: ownership, the valid
  // tags (one per group; if a group is given more than one, the last listed wins),
  // the swap, and which required groups are still missing.
  const [r] = await sql<{ authed: boolean; owned: boolean; missing: string[] }[]>`
    with me as (${meSql(who)}),
    img as (select id from images where id = ${imageId} and uploader_id = (select id from me where role = 'annotator')),
    valid as (
      select distinct on (group_id) id, group_id from tags
      where active and id = any(${tagIds}::int[]) and exists (select 1 from img)
      order by group_id, array_position(${tagIds}::int[], id) desc
    ),
    -- Rows to keep aren't deleted, so the insert skips them rather than colliding
    -- with a delete it can't see.
    gone as (
      delete from image_tags where image_id = ${imageId} and exists (select 1 from img)
        and tag_id <> all(array(select id from valid))
    ),
    added as (insert into image_tags (image_id, tag_id) select ${imageId}, id from valid on conflict do nothing)
    select exists (select 1 from me where role = 'annotator') as authed, exists (select 1 from img) as owned,
      array(select g.name from tag_groups g where g.required and g.active
            and not exists (select 1 from valid v where v.group_id = g.id) order by g.sort) as missing`;
  if (!r.authed) return fail("Your session has ended. Sign in again.");
  if (!r.owned) return fail("Image not found.");
  return r.missing.length ? fail(`Still needed: ${r.missing.join(", ")}.`) : { ok: true };
}

// Admin review --------------------------------------------------------------------------

export type ReviewAction = "accept" | "fix" | "send_back" | "drop" | "restore";

/**
 * The admin's blind answer, given before the question page shows the setter's
 * answer. Answering again replaces it.
 */
export async function recordAdminAnswer(adminId: string, questionId: string, choice: string, noteInput = ""): Promise<Result> {
  const q = await getQuestion(questionId);
  if (!q) return fail("Question not found.");
  const note = noteInput.trim();
  if (q.question_type === "description") {
    // The admin types their own answer, or says it can't be told.
    if (choice !== "typed" && choice !== "cant_tell") return fail("Write your answer.");
    if (choice === "typed" && !note) return fail("Write your answer.");
    if (note.length > MAX_ANSWER) return fail("Keep it under 1,000 characters.");
  } else if (choice !== "none" && choice !== "cant_tell" && !q.options.some((o) => o.id === choice)) {
    return fail("Pick an answer.");
  }
  await sql`insert into admin_answers (question_id, choice, note) values (${questionId}, ${choice}, ${note || null})
            on conflict (question_id) do update set choice = excluded.choice, note = excluded.note, answered_at = now()`;
  await audit(adminId, "question.admin_answer", questionId, { choice, note: note || null, setter: q.correct_option });
  return { ok: true };
}

export async function reviewQuestion(
  adminId: string,
  questionId: string,
  action: ReviewAction,
  input: { note?: string; prompt?: string; options?: string[]; correctIndex?: number },
): Promise<Result & { reviewed?: boolean }> {
  const q = await getQuestion(questionId);
  if (!q) return fail("Question not found.");
  const note = input.note?.trim() || null;
  // Before checking, Accept and Fix only mark the question as reviewed: it stays
  // written and still goes to grounding, where the checkers decide it.
  const unchecked = q.status === "written";
  // Whether a fix changed the question, so the standings only count real ones.
  let changed: boolean | undefined;

  switch (action) {
    case "accept":
      if (unchecked) {
        await sql`update questions set admin_reviewed_at = now(), admin_note = coalesce(${note}, admin_note), updated_at = now()
                  where id = ${questionId}`;
        break;
      }
      if (q.status === "accepted") return fail("It's already accepted.");
      if (q.status === "dropped") return fail("Restore the question before accepting it.");
      await sql`update questions set status = 'accepted', resolution = 'admin_accepted', admin_note = coalesce(${note}, admin_note),
                updated_at = now() where id = ${questionId}`;
      break;
    case "fix": {
      if (["dropped"].includes(q.status)) return fail("Restore the question before fixing it.");
      if (input.options && input.options.length !== q.options.length) {
        return fail("Keep the same number of options when fixing; recorded answers refer to them by position.");
      }
      const content = validateQuestionContent({
        prompt: input.prompt ?? q.prompt,
        options: input.options ?? q.options.map((o) => o.text),
        correctIndex: input.correctIndex ?? q.options.findIndex((o) => o.id === q.correct_option),
      }, q.question_type);
      if (!content.ok) return content;
      changed = content.prompt !== q.prompt || content.correct !== q.correct_option
        || JSON.stringify(content.options.map((o) => o.text)) !== JSON.stringify(q.options.map((o) => o.text));
      // Keep option ids stable for options whose position didn't change, so the
      // recorded checker and model choices still point at the same text.
      if (unchecked) {
        await sql`update questions set prompt = ${content.prompt}, options = ${sql.json(content.options)},
                  correct_option = ${content.correct}, admin_reviewed_at = now(),
                  admin_note = coalesce(${note}, admin_note), updated_at = now() where id = ${questionId}`;
        break;
      }
      await sql`update questions set prompt = ${content.prompt}, options = ${sql.json(content.options)},
                correct_option = ${content.correct}, status = 'accepted', resolution = 'admin_fixed',
                admin_note = coalesce(${note}, admin_note), updated_at = now() where id = ${questionId}`;
      break;
    }
    case "send_back":
      if (!note) return fail("Tell the setter what to fix.");
      if (q.status !== "flagged") return fail("Only flagged questions can be sent back.");
      await sql`update questions set status = 'returned', admin_note = ${note}, updated_at = now() where id = ${questionId}`;
      break;
    case "drop":
      // The setter sees the reason on their dashboard and can fix and resubmit.
      if (!note) return fail("Tell the setter why it was rejected.");
      if (q.status === "dropped") return fail("It's already rejected.");
      await sql`update questions set status = 'dropped', resolution = 'dropped', admin_note = ${note},
                updated_at = now() where id = ${questionId}`;
      break;
    case "restore":
      if (q.status !== "dropped") return fail("Only dropped questions can be restored.");
      await sql`update questions set status = 'flagged', resolution = null, updated_at = now() where id = ${questionId}`;
      break;
  }
  const reviewed = unchecked && (action === "accept" || action === "fix");
  await audit(adminId, reviewed ? `question.review_${action}` : `question.${action}`, questionId, {
    before: { status: q.status, prompt: q.prompt, options: q.options, correct: q.correct_option },
    note,
    ...(changed === undefined ? {} : { changed }),
  });
  return reviewed ? { ok: true, reviewed } : { ok: true };
}

// Admin browsing ---------------------------------------------------------------------------

export interface AdminQuestionRow {
  id: string;
  code: string;
  prompt: string;
  status: string;
  resolution: string | null;
  verifiability: Verifiability;
  admin_reviewed_at: Date | null;
  subtype_code: string;
  author_name: string;
  sprint_name: string;
  created_at: Date;
  checks_done: number;
  checks_total: number;
  starred: boolean;
  star_note: string | null;
  image: StoredImage;
}

export interface AdminQuestionFilters {
  /** A sprint id, SQL yielding one (a page's resolved scope), or null for all sprints. */
  sprintId: number | Fragment | null;
  status?: string;
  subtypeId?: number;
  verifiability?: string;
  authorId?: string;
  search?: string;
  /** Only the questions the admin starred. */
  starred?: boolean;
  page?: number;
}

export const ADMIN_PAGE_SIZE = 50;

/** Search text matches a question code (or its start, like "07-1.4") or words in the question. */
export function searchMatch(search: string) {
  const term = search.trim();
  const like = term.replace(/[%_\\]/g, "\\$&");
  return sql`(q.code ilike ${like + "%"} or q.prompt ilike ${"%" + like + "%"})`;
}

function filterWhere(f: AdminQuestionFilters) {
  return sql`
    ${f.sprintId ? sql`q.sprint_id = ${f.sprintId}` : sql`true`}
    and ${f.status === "unreviewed" ? sql`q.status = 'written' and q.admin_reviewed_at is null`
      : f.status === "reviewed" ? sql`q.status = 'written' and q.admin_reviewed_at is not null`
      : f.status ? sql`q.status = ${f.status}` : sql`true`}
    and ${f.subtypeId ? sql`q.subtype_id = ${f.subtypeId}` : sql`true`}
    and ${f.verifiability ? sql`q.verifiability = ${f.verifiability}` : sql`true`}
    and ${f.authorId ? sql`q.author_id = ${f.authorId}` : sql`true`}
    and ${f.search ? searchMatch(f.search) : sql`true`}
    and ${f.starred ? sql`exists (select 1 from question_stars qs where qs.question_id = q.id and qs.starred)` : sql`true`}`;
}

/** Every question matching the admin's filters, on any page. */
export async function adminQuestionIds(f: AdminQuestionFilters): Promise<string[]> {
  return (await sql<{ id: string }[]>`select q.id from questions q where ${filterWhere(f)}`).map((r) => r.id);
}

export async function adminListQuestions(f: AdminQuestionFilters): Promise<{ rows: AdminQuestionRow[]; total: number }> {
  return adminListQuestionsFrom(await oneStatement(adminListQuestionsParts(f)));
}

/** One page of the admin's question list and the total, as parts for one statement. */
export function adminListQuestionsParts(f: AdminQuestionFilters) {
  const page = Math.max(1, f.page ?? 1);
  return {
    aq_total: sql`select count(*)::int as total from questions q where ${filterWhere(f)}`,
    aq_rows: sql`
      select q.id, q.code, q.prompt, q.status, q.resolution, q.verifiability, q.admin_reviewed_at, st.code as subtype_code,
        u.display_name as author_name, s.name as sprint_name, q.created_at,
        i.id as image_id, i.storage, i.storage_key, i.version,
        (select count(*)::int from checks c where c.question_id = q.id and c.blind_choice is not null) as checks_done,
        (select count(*)::int from checks c where c.question_id = q.id) as checks_total,
        coalesce(qs.starred, false) as starred, qs.note as star_note
      from questions q join subtypes st on st.id = q.subtype_id join users u on u.id = q.author_id
      join sprints s on s.id = q.sprint_id join images i on i.id = q.image_id
      left join question_stars qs on qs.question_id = q.id
      where ${filterWhere(f)}
      order by case q.status when 'flagged' then 0 when 'returned' then 1 else 2 end, q.updated_at desc
      limit ${ADMIN_PAGE_SIZE} offset ${(page - 1) * ADMIN_PAGE_SIZE}`,
  };
}

export function adminListQuestionsFrom(r: Record<"aq_total" | "aq_rows", Row[]>): { rows: AdminQuestionRow[]; total: number } {
  return {
    total: (r.aq_total[0]?.total ?? 0) as number,
    rows: r.aq_rows.map((row) => ({
      ...(row as unknown as AdminQuestionRow),
      image: { id: row.image_id, storage: row.storage, storage_key: row.storage_key, version: row.version },
    })),
  };
}
