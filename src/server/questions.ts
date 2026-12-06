import "server-only";
import { audit } from "./audit";
import { sql, type Tx } from "./db";
import { optionOrder, type QuestionType, type Verifiability } from "./engine";
import { parseMarks, type Mark } from "./marks";
import { liveSprint, sprintAssignments, type Assignment, type Result } from "./sprints";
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
  const assignments = await sprintAssignments(sprint.id, userId);
  // One query for every topic's subtypes, split up below.
  const all = assignments.length
    ? await sql<(TopicSubtype & { category_id: number })[]>`
        select id, code, name, verifiability, question_type, category_id from subtypes
        where active and category_id in ${sql([...new Set(assignments.map((a) => a.category_id))])}
        order by sort, code`
    : [];
  const topics = assignments.map((a) => ({
    ...a,
    subtypes: all.filter((s) => (a.subtype_id ? s.id === a.subtype_id : s.category_id === a.category_id)),
  }));
  return { sprint, topics };
}

export async function createQuestion(userId: string, assignmentId: number, input: QuestionInput): Promise<Result & { id?: string }> {
  // Every check in one round trip: saving is latency-bound, not query-bound.
  const [ctx] = await sql<{
    sprint_id: number | null; sprint_status: string | null; assigned: boolean;
    verifiability: Verifiability | null; question_type: QuestionType | null; own_image: boolean; missing: string[];
  }[]>`
    select s.id as sprint_id, s.status as sprint_status, a.id is not null as assigned,
      st.verifiability, st.question_type,
      exists (select 1 from images where id = ${input.imageId} and uploader_id = ${userId}) as own_image,
      array(select g.name from tag_groups g
            where g.required and g.active and not exists (
              select 1 from image_tags it join tags t on t.id = it.tag_id
              where it.image_id = ${input.imageId} and t.group_id = g.id)
            order by g.sort) as missing
    from (select 1) one
    left join sprints s on s.status in ('writing', 'verifying')
    left join assignments a on a.id = ${assignmentId} and a.annotator_id = ${userId} and a.sprint_id = s.id
    left join subtypes st on st.id = ${input.subtypeId} and st.active and st.category_id = a.category_id
      and (a.subtype_id is null or st.id = a.subtype_id)
    limit 1`;
  if (ctx.sprint_status !== "writing") return fail("Writing is closed right now.");
  if (!ctx.assigned) return fail("That topic isn't assigned to you.");
  if (!ctx.question_type || !ctx.verifiability) return fail("Pick a subtype from your topic.");
  const sprint = { id: ctx.sprint_id! };
  const subtype = { verifiability: ctx.verifiability, question_type: ctx.question_type };
  // The subtype decides the question's type.
  const content = validateQuestionContent(input, subtype.question_type);
  if (!content.ok) return content;
  const marks = parseMarks(input.marks);
  if (!marks.ok) return marks;
  if (!ctx.own_image) return fail("Pick one of your images.");
  if (ctx.missing.length) return fail(`Tag the image first: ${ctx.missing.join(", ")}.`);

  const [row] = await sql<{ id: string }[]>`
    insert into questions (sprint_id, assignment_id, author_id, image_id, subtype_id, verifiability, question_type,
                           prompt, options, correct_option, marks)
    values (${sprint.id}, ${assignmentId}, ${userId}, ${input.imageId}, ${input.subtypeId}, ${subtype.verifiability},
            ${subtype.question_type}, ${content.prompt}, ${sql.json(content.options)}, ${content.correct}, ${sql.json(marks.marks)})
    returning id`;
  return { ok: true, id: row.id };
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
  userId: string,
  questionId: string,
  input: QuestionInput,
): Promise<Result & { rechecking?: boolean }> {
  const [[q], [image]] = await Promise.all([
    sql<{ status: string; sprint_status: string; assignment_id: number; category_id: number; topic_subtype: number | null }[]>`
      select q.status, s.status as sprint_status, q.assignment_id, a.category_id, a.subtype_id as topic_subtype
      from questions q join sprints s on s.id = q.sprint_id join assignments a on a.id = q.assignment_id
      where q.id = ${questionId} and q.author_id = ${userId}`,
    sql`select 1 from images where id = ${input.imageId} and uploader_id = ${userId}`,
  ]);
  if (!q) return fail("Question not found.");
  if (!setterCanEdit(q.status, q.sprint_status)) return fail("This question can't be edited any more.");
  const [subtype] = await sql<{ verifiability: Verifiability; question_type: QuestionType }[]>`
    select verifiability, question_type from subtypes where id = ${input.subtypeId} and category_id = ${q.category_id}
      and ${q.topic_subtype ? sql`id = ${q.topic_subtype}` : sql`true`}`;
  if (!subtype) return fail("Pick a subtype from your topic.");
  // The form is laid out for the subtype's type, so saving gives the question that type.
  const content = validateQuestionContent(input, subtype.question_type);
  if (!content.ok) return content;
  const marks = parseMarks(input.marks);
  if (!marks.ok) return marks;
  if (!image) return fail("Pick one of your images.");

  return sql.begin(async (tx) => {
    // Locked so a checker answering at this moment goes either before the edit or not at all.
    const [now] = await tx<{ status: string; sprint_status: string; prompt: string; options: Option[]; correct_option: string; marks: Mark[] }[]>`
      select q.status, s.status as sprint_status, q.prompt, q.options, q.correct_option, q.marks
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
    select q.status, s.status as sprint_status from questions q join sprints s on s.id = q.sprint_id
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
      q.verifiability, s.name as sprint_name, s.status as sprint_status, q.created_at,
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

export async function setImageTags(userId: string, imageId: string, tagIds: number[]): Promise<Result> {
  // Runs on every tag click, so: one parallel read, then one write statement.
  const [[image], valid, required] = await Promise.all([
    sql`select 1 from images where id = ${imageId} and uploader_id = ${userId}`,
    // One tag per group; if a group is given more than one, the last one listed wins.
    sql<{ id: number; group_id: number }[]>`
      select distinct on (group_id) id, group_id from tags where active and id = any(${tagIds}::int[])
      order by group_id, array_position(${tagIds}::int[], id) desc`,
    sql<{ id: number; name: string }[]>`select id, name from tag_groups where required and active order by sort`,
  ]);
  if (!image) return fail("Image not found.");
  const ids = valid.map((v) => v.id);
  // One statement is atomic on its own. Rows to keep aren't deleted, so the insert
  // skips them rather than colliding with a delete it can't see.
  await sql`
    with gone as (delete from image_tags where image_id = ${imageId} and tag_id <> all(${ids}::int[]))
    insert into image_tags (image_id, tag_id) select ${imageId}, unnest(${ids}::int[])
    on conflict do nothing`;
  // The image's tags are now exactly `valid`, so what's missing follows from it.
  const missing = required.filter((g) => !valid.some((v) => v.group_id === g.id)).map((g) => g.name);
  return missing.length ? fail(`Still needed: ${missing.join(", ")}.`) : { ok: true };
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
  image: StoredImage;
}

export interface AdminQuestionFilters {
  sprintId: number | null;
  status?: string;
  subtypeId?: number;
  verifiability?: string;
  authorId?: string;
  search?: string;
  page?: number;
}

export const ADMIN_PAGE_SIZE = 50;

/** Search text matches a question code (or its start, like "07-1.4") or words in the question. */
function searchMatch(search: string) {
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
    and ${f.search ? searchMatch(f.search) : sql`true`}`;
}

/** Every question matching the admin's filters, on any page. */
export async function adminQuestionIds(f: AdminQuestionFilters): Promise<string[]> {
  return (await sql<{ id: string }[]>`select q.id from questions q where ${filterWhere(f)}`).map((r) => r.id);
}

export async function adminListQuestions(f: AdminQuestionFilters): Promise<{ rows: AdminQuestionRow[]; total: number }> {
  const where = filterWhere(f);
  const [{ total }] = await sql<{ total: number }[]>`select count(*)::int as total from questions q where ${where}`;
  const page = Math.max(1, f.page ?? 1);
  const rows = await sql`
    select q.id, q.code, q.prompt, q.status, q.resolution, q.verifiability, q.admin_reviewed_at, st.code as subtype_code,
      u.display_name as author_name, s.name as sprint_name, q.created_at,
      i.id as image_id, i.storage, i.storage_key, i.version,
      (select count(*)::int from checks c where c.question_id = q.id and c.blind_choice is not null) as checks_done,
      (select count(*)::int from checks c where c.question_id = q.id) as checks_total
    from questions q join subtypes st on st.id = q.subtype_id join users u on u.id = q.author_id
    join sprints s on s.id = q.sprint_id join images i on i.id = q.image_id
    where ${where}
    order by case q.status when 'flagged' then 0 when 'returned' then 1 else 2 end, q.updated_at desc
    limit ${ADMIN_PAGE_SIZE} offset ${(page - 1) * ADMIN_PAGE_SIZE}`;
  return {
    total,
    rows: rows.map((r) => ({
      ...(r as unknown as AdminQuestionRow),
      image: { id: r.image_id, storage: r.storage, storage_key: r.storage_key, version: r.version },
    })),
  };
}
