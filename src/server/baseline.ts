import "server-only";
import type { Fragment } from "postgres";
import { audit } from "./audit";
import { endAllSessions, meSql, type SessionUser, type Who } from "./auth";
import { sql } from "./db";
import type { Mark } from "./marks";
import { generatePassword, hashPassword, normalizeUsername, USERNAME_PATTERN } from "./password";
import type { StoredImage } from "./storage";

/**
 * The human baseline: ordinary people ("baseliners") answer the benchmark's
 * multiple-choice questions so the models can be compared with humans. A baseliner
 * only answers: one accepted MCQ or true/false question at a time, picked at random
 * from the types the admin gave them, options shuffled for them, no feedback, and
 * no changing an answer once it's in. See db/migrations/0032_human_baseline.sql.
 */

export const BASELINE_GROUPS = [
  { id: "licensed_hsc", label: "Licence + HSC", long: "Has a driving licence and passed HSC" },
  { id: "hsc", label: "HSC, no licence", long: "Passed HSC, no driving licence" },
  { id: "below_hsc", label: "Below HSC", long: "Hasn't passed HSC" },
] as const;

export type BaselineGroup = (typeof BASELINE_GROUPS)[number]["id"];

export const groupLabel = (id: string) => BASELINE_GROUPS.find((g) => g.id === id)?.label ?? id;

/**
 * The annotators' blind answers count towards the human baseline too, in groups of their
 * own: they study traffic or civil engineering and wrote the dataset, so they aren't the
 * baseliners' ordinary people. See db/migrations/0038_annotator_backgrounds.sql.
 */
export const ANNOTATOR_GROUPS = [
  { id: "traffic_licensed", label: "Traffic student, licence", long: "Traffic engineering student with a driving licence" },
  { id: "traffic", label: "Traffic student", long: "Traffic engineering student, no driving licence" },
  { id: "civil", label: "Civil student", long: "Passed HSC, civil engineering student, no driving licence" },
] as const;

/** An annotator whose background the admin hasn't set. */
export const NO_BACKGROUND = "unset";

export const humanGroupLabel = (id: string) =>
  [...BASELINE_GROUPS, ...ANNOTATOR_GROUPS].find((g) => g.id === id)?.label ?? "Background not set";

const isGroup = (id: string): id is BaselineGroup => BASELINE_GROUPS.some((g) => g.id === id);

/** The question types a baseliner can be limited to: every type but the hidden Uncategorised one. */
export const baselineCategoriesSql = (): Fragment => sql`
  select id, code, name from categories where not system order by sort, code`;

export interface BaselineCategory {
  id: number;
  code: string;
  name: string;
}

/**
 * The question lists a baseliner can be limited to (see 0032_question_lists.sql), such as
 * hard_1124, the final dataset. `questions` is how many of each are open to a baseliner:
 * accepted multiple choice or true/false.
 */
export const baselineListsSql = (): Fragment => sql`
  select l.name, l.description, (
    select count(*) from question_list_items i join questions q on q.id = i.question_id
    where i.list = l.name and q.status = 'accepted' and q.question_type in ('mcq', 'true_false'))::int as questions
  from question_lists l order by l.created_at desc, l.name`;

export interface BaselineList {
  name: string;
  description: string;
  questions: number;
}

/**
 * The questions open to the baseliner in `b` (a row of human_baseliners): accepted,
 * multiple choice or true/false, in one of their types and on their question list if
 * they have one. Aliases q (questions) and st (subtypes).
 */
function poolWhere(b: Fragment): Fragment {
  return sql`q.status = 'accepted' and q.question_type in ('mcq', 'true_false')
    and (${b}.category_ids is null or st.category_id = any(${b}.category_ids))
    and (${b}.list is null or exists (
      select 1 from question_list_items li where li.list = ${b}.list and li.question_id = q.id))`;
}

// Accounts -----------------------------------------------------------------------------------

function cleanCategories(ids: number[]): number[] | null {
  const clean = [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))];
  return clean.length ? clean : null;
}

/** The list's name, null for none, or false when no such list exists. */
async function cleanList(name: string): Promise<string | null | false> {
  if (!name) return null;
  const [row] = await sql`select 1 from question_lists where name = ${name}`;
  return row ? name : false;
}

export async function createBaseliner(
  adminId: string,
  input: { username: string; displayName: string; group: string; categoryIds: number[]; list: string },
): Promise<{ ok: true; username: string; password: string } | { ok: false; error: string }> {
  const username = normalizeUsername(input.username);
  const name = input.displayName.trim();
  if (!USERNAME_PATTERN.test(username)) {
    return { ok: false, error: "Usernames are 3–32 characters: letters, digits, dot, dash or underscore." };
  }
  if (!name || name.length > 80) return { ok: false, error: "Give a display name (up to 80 characters)." };
  if (!isGroup(input.group)) return { ok: false, error: "Pick a group." };
  const list = await cleanList(input.list);
  if (list === false) return { ok: false, error: "That question list no longer exists." };
  const [taken] = await sql`select 1 from users where username = ${username}`;
  if (taken) return { ok: false, error: `"${username}" is already taken.` };

  const password = generatePassword();
  const hash = await hashPassword(password);
  const categories = cleanCategories(input.categoryIds);
  await sql.begin(async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      insert into users (username, display_name, role, password_hash)
      values (${username}, ${name}, 'baseliner', ${hash}) returning id`;
    await tx`insert into human_baseliners (user_id, grp, category_ids, list)
             values (${row.id}, ${input.group}, ${categories}::int[], ${list})`;
    await audit(adminId, "baseliner.create", row.id, { username, group: input.group, categories, list }, tx);
  });
  return { ok: true, username, password };
}

export async function updateBaseliner(
  adminId: string,
  userId: string,
  input: { displayName: string; group: string; categoryIds: number[]; list: string },
): Promise<string | null> {
  const name = input.displayName.trim();
  if (!name || name.length > 80) return "Give a display name (up to 80 characters).";
  if (!isGroup(input.group)) return "Pick a group.";
  const list = await cleanList(input.list);
  if (list === false) return "That question list no longer exists.";
  const categories = cleanCategories(input.categoryIds);
  const done = await sql.begin(async (tx) => {
    const [row] = await tx`update human_baseliners set grp = ${input.group}, category_ids = ${categories}::int[], list = ${list}
                           where user_id = ${userId} returning 1`;
    if (!row) return false;
    await tx`update users set display_name = ${name} where id = ${userId} and role = 'baseliner'`;
    // A question shown but not answered that's now outside their types or list goes back to the pool.
    await tx`delete from human_baseline_answers a using human_baseliners b
             where b.user_id = ${userId} and a.user_id = b.user_id and a.chosen_option is null and not exists (
               select 1 from questions q join subtypes st on st.id = q.subtype_id
               where q.id = a.question_id and ${poolWhere(sql`b`)})`;
    await audit(adminId, "baseliner.update", userId, { display_name: name, group: input.group, categories, list }, tx);
    return true;
  });
  return done ? null : "Baseliner not found.";
}

export async function resetBaselinerPassword(adminId: string, userId: string): Promise<string | null> {
  const password = generatePassword();
  const [row] = await sql`update users set password_hash = ${await hashPassword(password)}, failed_logins = 0,
                          locked_until = null, password_changed_at = now()
                          where id = ${userId} and role = 'baseliner' returning 1`;
  if (!row) return null;
  await endAllSessions(userId);
  await audit(adminId, "baseliner.reset_password", userId);
  return password;
}

export async function setBaselinerActive(adminId: string, userId: string, active: boolean): Promise<void> {
  await sql`update users set active = ${active} where id = ${userId} and role = 'baseliner'`;
  if (!active) await endAllSessions(userId);
  await audit(adminId, active ? "baseliner.restore" : "baseliner.revoke", userId);
}

/** Files an annotator under a background (none when it's empty), and counts them in the human baseline or not. */
export async function setAnnotatorBackground(adminId: string, userId: string, background: string, inBaseline: boolean): Promise<string | null> {
  if (background && !ANNOTATOR_GROUPS.some((g) => g.id === background)) return "Pick a background.";
  const [person] = await sql`select 1 from users where id = ${userId} and role = 'annotator'`;
  if (!person) return "Annotator not found.";
  await sql`insert into annotator_backgrounds (user_id, background, in_baseline) values (${userId}, ${background || null}, ${inBaseline})
            on conflict (user_id) do update set background = excluded.background, in_baseline = excluded.in_baseline, updated_at = now()`;
  await audit(adminId, "annotator.background", userId, { background: background || null, in_baseline: inBaseline });
  return null;
}

// Schedule -------------------------------------------------------------------------------------

/** The baseline runs over these days, both included, by the calendar in Dhaka. */
export const BASELINE_START = "2026-12-20";
export const BASELINE_END = "2026-12-26";

const DAY_MS = 86_400_000;
const dayNumber = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`) / DAY_MS;

/**
 * How many of `total` questions someone should have answered by the end of today to finish
 * by BASELINE_END at an even pace: an equal share for every day of the baseline so far,
 * today included. None before it starts, all of them from its last day on.
 */
export function baselineTarget(total: number, now = new Date()): { target: number; day: number; days: number } {
  const today = now.toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" }); // YYYY-MM-DD
  const days = dayNumber(BASELINE_END) - dayNumber(BASELINE_START) + 1;
  const day = Math.min(days, Math.max(0, dayNumber(today) - dayNumber(BASELINE_START) + 1));
  return { target: Math.ceil((total * day) / days), day, days };
}

// Answering ------------------------------------------------------------------------------------

export interface BaselineTask {
  question_id: string;
  /** The question's type and its fine-grained category (subtype), by name. */
  category: string;
  subtype: string;
  prompt: string;
  question_type: "mcq" | "true_false";
  /** In the order this person sees them. */
  options: { id: string; text: string }[];
  marks: Mark[];
  image: StoredImage;
}

export interface BaselinePage {
  me: SessionUser | null;
  group: BaselineGroup | null;
  task: BaselineTask | null;
  answered: number;
  /** Questions in their pool they haven't answered yet, the one on screen included. */
  left: number;
}

/**
 * The baseliner's page in one statement: who they are, their progress, and the question
 * to answer. The question waiting for them stays the same until they answer it; when
 * none is waiting, a random one from their pool is picked and recorded with a freshly
 * shuffled option order (true/false keeps True, False).
 */
export async function baselinePageData(who: Who): Promise<BaselinePage> {
  const [row] = await sql<
    {
      me: SessionUser | null; grp: BaselineGroup | null; answered: number; left: number;
      task: (Omit<BaselineTask, "options"> & { options: { id: string; text: string }[]; option_order: string[] }) | null;
    }[]
  >`
    with me as (${meSql(who)}),
    b as (select hb.* from human_baseliners hb join me on me.id = hb.user_id where me.role = 'baseliner'),
    waiting as (
      select a.question_id, a.option_order from human_baseline_answers a join b on b.user_id = a.user_id
      join questions q on q.id = a.question_id join subtypes st on st.id = q.subtype_id
      where a.chosen_option is null and ${poolWhere(sql`b`)}),
    picked as (
      insert into human_baseline_answers (user_id, question_id, option_order)
      select b.user_id, q.id,
        (select jsonb_agg(o.value -> 'id' order by case when q.question_type = 'true_false' then o.n else random() end)
         from jsonb_array_elements(q.options) with ordinality o(value, n))
      from b, questions q join subtypes st on st.id = q.subtype_id
      where not exists (select 1 from waiting) and ${poolWhere(sql`b`)}
        and not exists (select 1 from human_baseline_answers x where x.user_id = b.user_id and x.question_id = q.id)
      order by random() limit 1
      on conflict do nothing
      returning question_id, option_order),
    current as (select * from waiting union all select * from picked limit 1)
    select (select row_to_json(me) from me) as me, (select grp from b) as grp,
      (select count(*) from human_baseline_answers a join b on b.user_id = a.user_id
       where a.chosen_option is not null)::int as answered,
      (select count(*) from b, questions q join subtypes st on st.id = q.subtype_id
       where ${poolWhere(sql`b`)} and not exists (
         select 1 from human_baseline_answers x where x.user_id = b.user_id and x.question_id = q.id and x.chosen_option is not null)
      )::int as left,
      (select json_build_object(
         'question_id', q.id, 'category', cat.name, 'subtype', st.name, 'prompt', q.prompt, 'question_type', q.question_type, 'options', q.options,
         'option_order', c.option_order, 'marks', q.marks,
         'image', json_build_object('id', i.id, 'storage', i.storage, 'storage_key', i.storage_key, 'version', i.version))
       from current c join questions q on q.id = c.question_id join images i on i.id = q.image_id
       join subtypes st on st.id = q.subtype_id join categories cat on cat.id = st.category_id) as task`;

  const task = row.task
    ? {
        question_id: row.task.question_id,
        category: row.task.category,
        subtype: row.task.subtype,
        prompt: row.task.prompt,
        question_type: row.task.question_type,
        marks: row.task.marks ?? [],
        image: row.task.image,
        options: row.task.option_order
          .map((id) => row.task!.options.find((o) => o.id === id))
          .filter((o): o is { id: string; text: string } => Boolean(o)),
      }
    : null;
  return { me: row.me, group: row.grp, task, answered: row.answered, left: row.left };
}

/** Records the answer to the question waiting for them. An answer is final. */
export async function submitBaselineAnswer(who: Who, questionId: string, choice: string): Promise<string | null> {
  const [row] = await sql<{ signed_in: boolean; saved: boolean }[]>`
    with me as (${meSql(who)}),
    saved as (
      update human_baseline_answers a set chosen_option = ${choice}, answered_at = now()
      from me where me.role = 'baseliner' and a.user_id = me.id and a.question_id = ${questionId}
        and a.chosen_option is null and a.option_order ? ${choice}
      returning 1)
    select exists (select 1 from me where role = 'baseliner') as signed_in, exists (select 1 from saved) as saved`;
  if (!row.signed_in) return "Your session has ended. Sign in again.";
  if (!row.saved) return "This question was already answered or has changed. Carry on with the next one.";
  return null;
}

// Results ----------------------------------------------------------------------------------------

/**
 * Answers that count, one row each: given, on a question that is still an accepted
 * MCQ or true/false. Use as a subquery: from (${counted()}) x.
 */
const counted = (): Fragment => sql`
  select a.user_id, a.question_id, b.grp, st.category_id, a.chosen_option = q.correct_option as is_right,
    extract(epoch from a.answered_at - a.shown_at)::float as seconds
  from human_baseline_answers a join human_baseliners b on b.user_id = a.user_id
  join questions q on q.id = a.question_id join subtypes st on st.id = q.subtype_id
  where a.chosen_option is not null and q.status = 'accepted' and q.question_type in ('mcq', 'true_false')`;

export interface BaselinerRow {
  id: string;
  username: string;
  display_name: string;
  active: boolean;
  last_login_at: Date | null;
  created_at: Date;
  grp: BaselineGroup;
  category_ids: number[] | null;
  list: string | null;
  pool: number;
  answered: number;
}

/** Every baseliner with their progress. Pass an id for one person. Scores come from answerCellsSql. */
export const baselinerTableSql = (id?: string): Fragment => sql`
  select u.id, u.username, u.display_name, u.active, u.last_login_at, u.created_at, hb.grp, hb.category_ids, hb.list,
    (select count(*) from questions q join subtypes st on st.id = q.subtype_id where ${poolWhere(sql`hb`)})::int as pool,
    (select count(*) from (${counted()}) x where x.user_id = u.id)::int as answered
  from users u join human_baseliners hb on hb.user_id = u.id
  where u.role = 'baseliner' and ${id ? sql`u.id = ${id}` : sql`true`}
  order by u.active desc, hb.grp, u.display_name`;

/**
 * Which questions the analysis covers, as SQL for a question list's name, or null for every
 * accepted question. `param` is the page's ?set=: "all", a list, or nothing for the list most
 * baseliners are on, since scores only compare on the same questions.
 */
export function answerSet(param: string | string[] | undefined): Fragment {
  const name = Array.isArray(param) ? param[0] : param;
  if (name === "all") return sql`null::text`;
  if (name) return sql`(select name from question_lists where name = ${name})`;
  return sql`(select list from human_baseliners where list is not null group by list order by count(*) desc, list limit 1)`;
}

export interface Human {
  id: string;
  username: string;
  display_name: string;
  active: boolean;
  kind: "baseliner" | "annotator";
  /** A BASELINE_GROUPS or ANNOTATOR_GROUPS id, or NO_BACKGROUND. */
  grp: string;
  /** False for an annotator the admin left out: none of their answers count here. */
  in_baseline: boolean;
}

/** Everyone whose answers can count: baseliners, and annotators for their blind answers. */
export const humansSql = (): Fragment => sql`
  select u.id, u.username, u.display_name, u.active, u.role as kind,
    coalesce(hb.grp, ab.background, ${NO_BACKGROUND}) as grp, coalesce(ab.in_baseline, true) as in_baseline
  from users u left join human_baseliners hb on hb.user_id = u.id
  left join annotator_backgrounds ab on ab.user_id = u.id
  where hb.user_id is not null or u.role = 'annotator'
  order by u.display_name`;

/**
 * Every answer that counts in the set, packed into one row per person and subtype (see
 * AnswerCell): baseliners' answers, and annotators' blind ones, given before they saw the
 * setter's, unless they're left out. "None of these" and "can't tell" count as wrong, as every accepted question
 * has a right option.
 */
export const answerCellsSql = (set: Fragment): Fragment => sql`
  select x.user_id, x.subtype_id, json_agg(x.is_right::int order by x.question_id) as ok,
    json_agg(round(x.seconds::numeric, 1)::float order by x.question_id) as s
  from (
    select a.user_id, a.question_id, a.chosen_option = q.correct_option as is_right,
      extract(epoch from a.answered_at - a.shown_at) as seconds, q.subtype_id, q.status, q.question_type
    from human_baseline_answers a join human_baseliners b on b.user_id = a.user_id
    join questions q on q.id = a.question_id
    where a.chosen_option is not null
    union all
    select c.checker_id, c.question_id, c.blind_choice = q.correct_option,
      extract(epoch from c.blind_at - c.opened_at), q.subtype_id, q.status, q.question_type
    from checks c join users u on u.id = c.checker_id and u.role = 'annotator'
    join questions q on q.id = c.question_id
    where c.blind_choice is not null
      and not exists (select 1 from annotator_backgrounds ab where ab.user_id = c.checker_id and not ab.in_baseline)) x
  where x.status = 'accepted' and x.question_type in ('mcq', 'true_false')
    and (${set} is null or exists (
      select 1 from question_list_items li where li.list = ${set} and li.question_id = x.question_id))
  group by x.user_id, x.subtype_id`;

/** Every subtype with its type, in taxonomy order. */
export const taxonomySql = (): Fragment => sql`
  select st.id, st.code, st.name, c.id as category_id, c.code as category_code, c.name as category_name
  from subtypes st join categories c on c.id = st.category_id
  order by c.sort, c.code, st.sort, st.code`;

/** The parts of a page's statement that the analysis needs. */
export const analysisParts = (set: Fragment) => ({
  humans: humansSql(),
  cells: answerCellsSql(set),
  taxonomy: taxonomySql(),
  shown: sql`select ${set} as name`,
});

export interface ModelVsHumanRow {
  model: string;
  questions: number;
  model_acc: number;
  human_acc: number;
  licensed_hsc: number | null;
  hsc: number | null;
  below_hsc: number | null;
}

/**
 * Each model against the humans on the same questions: every question at least one
 * baseliner answered and the model has an answer to (its latest; one it didn't give
 * counts as wrong). Human accuracy is per question, then averaged, so each question
 * weighs the same for both.
 */
export const modelsVsHumansSql = (): Fragment => sql`
  with hq as (
    select x.question_id, avg(x.is_right::int)::float as h,
      avg(x.is_right::int) filter (where x.grp = 'licensed_hsc')::float as licensed_hsc,
      avg(x.is_right::int) filter (where x.grp = 'hsc')::float as hsc,
      avg(x.is_right::int) filter (where x.grp = 'below_hsc')::float as below_hsc
    from (${counted()}) x group by x.question_id),
  ma as (
    select distinct on (ma.model_id, ma.question_id) ma.model_id, ma.question_id, ma.chosen_option
    from model_answers ma join hq on hq.question_id = ma.question_id
    where ma.error is null
    order by ma.model_id, ma.question_id, ma.created_at desc)
  select m.name as model, count(*)::int as questions,
    avg((ma.chosen_option is not distinct from q.correct_option)::int)::float as model_acc,
    avg(hq.h)::float as human_acc, avg(hq.licensed_hsc)::float as licensed_hsc,
    avg(hq.hsc)::float as hsc, avg(hq.below_hsc)::float as below_hsc
  from ma join hq on hq.question_id = ma.question_id join questions q on q.id = ma.question_id
  join models m on m.id = ma.model_id
  where m.active
  group by m.id, m.name
  order by model_acc desc, m.name`;

/** Every answer given, for the CSV download. */
export async function baselineAnswerRecords() {
  return sql<
    {
      username: string; name: string; grp: string; code: string; category: string; subtype: string; question_type: string;
      status: string; prompt: string; options: { id: string; text: string }[]; option_order: string[];
      chosen_option: string; correct_option: string; shown_at: Date; answered_at: Date;
    }[]
  >`
    select u.username, u.display_name as name, b.grp, q.code, c.code || '. ' || c.name as category,
      st.code || ' ' || st.name as subtype, q.question_type, q.status, q.prompt, q.options, a.option_order,
      a.chosen_option, q.correct_option, a.shown_at, a.answered_at
    from human_baseline_answers a join human_baseliners b on b.user_id = a.user_id join users u on u.id = a.user_id
    join questions q on q.id = a.question_id join subtypes st on st.id = q.subtype_id
    join categories c on c.id = st.category_id
    where a.chosen_option is not null
    order by u.username, a.answered_at`;
}
