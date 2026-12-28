import "server-only";
import type { Fragment } from "postgres";
import { annotatorOr, meQuery, meSql, type SessionUser } from "./auth";
import { markOpenedSql, queueFrom, queueSql, sameSprint, taskFrom, taskSql, type QueueItem, type QueueRow, type TaskView } from "./checks";
import { sql } from "./db";
import { groundsOnlySql, setterStageSql } from "./sprints";
import { RULES, type BaselineCell, type ExpertAnswer } from "@/app/standings/score";
import { jsonColumns } from "./one";
import { revive } from "./revive";
import { COMPLETE, DAY_ZONE, MATCHED } from "./stats";
import type { QuestionType, Verifiability } from "./engine";
import type { Mark } from "./marks";
import type { Option } from "./questions";
import type { StoredImage } from "./storage";
import { splitPath } from "./videos";

/**
 * The data behind each annotator page, one SQL statement per page: the session
 * check and every read come back together as JSON columns, so opening a tab costs
 * one database round trip. The pieces below are columns or CTEs in those
 * statements, and expect a `me` CTE (the signed-in user) and, where noted, `live`.
 */

/** The live sprints: at most one being written, and any number being verified. */
const liveSql = (): Fragment =>
  sql`select id, name, status, kind, expert_quota, writing_deadline, checking_deadline, writing_ended_at,
        writing_ended_at is not null as writing_stopped
      from sprints where status in ('writing', 'verifying')`;

/** The live sprint being written, if any. Needs `live`. */
const writingSql = (): Fragment => sql`(select row_to_json(live) from live where status = 'writing')`;

/** Whether the signed-in user only checks (grounds) in the live sprints. */
const grounderSql = (): Fragment => groundsOnlySql(sql`(select id from me)`);

export interface TopicView {
  id: number;
  /** Null for an expert's open topic: any subtype. */
  category_code: string | null;
  category_name: string | null;
  subtype_id: number | null;
  subtype_code: string | null;
  subtype_name: string | null;
  target: number;
  written: number;
  subtypes: TopicSubtypeView[];
}

export interface TopicSubtypeView {
  id: number;
  code: string;
  name: string;
  verifiability: Verifiability;
  question_type: QuestionType;
  /** Its type, e.g. "3. Signs". */
  category: string;
}

/**
 * The subtypes topic `a` allows, as JSON for the write form: its type's active ones, or
 * its one subtype; an expert's open topic allows every active subtype but descriptions.
 * `own`, when editing, is the question's own subtype, kept even if it was since hidden.
 */
const topicSubtypesSql = (own?: Fragment): Fragment => {
  const fits = sql`case when a.category_id is null then c2.active and not s2.system and s2.question_type <> 'description'
                        else s2.category_id = a.category_id and (a.subtype_id is null or s2.id = a.subtype_id) end`;
  const where = own
    // As before for a topic of one subtype: that subtype, hidden or not.
    ? sql`(${fits} and (s2.active or a.subtype_id is not null)) or (s2.id = ${own} and (a.category_id is null or ${fits}))`
    : sql`s2.active and ${fits}`;
  return sql`coalesce((
        select json_agg(json_build_object('id', s2.id, 'code', s2.code, 'name', s2.name, 'verifiability', s2.verifiability,
                 'question_type', s2.question_type, 'category', c2.code || '. ' || c2.name) order by c2.sort, c2.code, s2.sort, s2.code)
        from subtypes s2 join categories c2 on c2.id = s2.category_id
        where ${where}), '[]')`;
};

/** The signed-in setter's topics in the sprint being written, each with the subtypes it allows. Needs `live`. */
const topicsSql = (): Fragment => sql`coalesce((
  select json_agg(t order by t.category_sort nulls first, t.category_code nulls first, t.subtype_sort nulls first) from (
    select a.id, c.code as category_code, c.name as category_name, c.sort as category_sort,
      a.subtype_id, st.code as subtype_code, st.name as subtype_name, st.sort as subtype_sort, a.target,
      (select count(*) from questions q where q.assignment_id = a.id and q.status <> 'dropped')::int as written,
      ${topicSubtypesSql()} as subtypes
    from assignments a left join categories c on c.id = a.category_id left join subtypes st on st.id = a.subtype_id
    where a.sprint_id = (select id from live where status = 'writing') and a.annotator_id = (select id from me)) t), '[]')`;

export interface ImageRow extends StoredImage {
  source_video: string | null;
  source_time: number | null;
  tag_ids: number[];
}

/** The signed-in user's images, newest first, with their tag ids. */
const imagesSql = (): Fragment => sql`coalesce((
  select json_agg(json_build_object('id', i.id, 'storage', i.storage, 'storage_key', i.storage_key, 'version', i.version,
           'source_video', i.source_video, 'source_time', i.source_time,
           'tag_ids', array(select it.tag_id from image_tags it where it.image_id = i.id)) order by i.created_at desc)
  from images i where i.uploader_id = (select id from me)), '[]')`;

/** The active video library, with how many frames the signed-in user took from each. */
const videosSql = (): Fragment => sql`coalesce((
  select json_agg(json_build_object('id', v.id, 'repo', v.repo, 'path', v.path,
           'frames', (select count(*) from images i
                      where i.uploader_id = (select id from me) and i.source_repo = v.repo and i.source_video = v.path))
         order by v.repo, v.path)
  from videos v where v.active), '[]')`;

/** Active tag groups with their active tags. */
const tagGroupsSql = (): Fragment => sql`coalesce((
  select json_agg(json_build_object('id', g.id, 'name', g.name, 'required', g.required,
           'tags', coalesce((select json_agg(json_build_object('id', t.id, 'name', t.name) order by t.sort, t.name)
                             from tags t where t.group_id = g.id and t.active), '[]')) order by g.sort, g.name)
  from tag_groups g where g.active), '[]')`;

type VideoRow = { id: number; repo: string; path: string; frames: number };
type TagGroupRow = { id: number; name: string; required: boolean; tags: { id: number; name: string }[] };
const withNames = (videos: VideoRow[]) => videos.map((v) => ({ ...v, ...splitPath(v.path) }));

type LiveSprint = {
  id: number;
  name: string;
  status: "writing" | "verifying";
  kind: "standard" | "expert";
  /** In an expert sprint, how many questions each expert writes. */
  expert_quota: number | null;
  /** ISO timestamps: they arrive inside JSON. */
  writing_deadline: string | null;
  checking_deadline: string | null;
  /** When writing stopped, if it has; setters can't write after it. */
  writing_ended_at: string | null;
  writing_stopped: boolean;
};

/** A sprint being verified, with the signed-in checker's part in it. */
export type CheckingSprint = { sprint: LiveSprint; todo: QueueItem[]; done: number };

/** The verifying sprints this person has checks in, or just the first one if they have none. */
function checkingFrom(live: LiveSprint[], rows: QueueRow[]): CheckingSprint[] {
  const all = live
    .filter((s) => s.status === "verifying")
    .map((sprint) => ({ sprint, ...queueFrom(rows.filter((r) => r.sprint_id === sprint.id)) }));
  const mine = all.filter((c) => c.todo.length + c.done > 0);
  return mine.length ? mine : all.slice(0, 1);
}

const allLiveSql = (): Fragment => sql`coalesce((select json_agg(live order by live.id) from live), '[]')`;

// Pages ---------------------------------------------------------------------------------

export async function homeData() {
  const [row] = await sql<{
    me: SessionUser | null; live: LiveSprint[]; topics: TopicView[]; grounder: boolean; returned: number;
    dropped: { id: string; code: string; prompt: string; admin_note: string | null }[]; queue: QueueRow[]; paused: boolean;
  }[]>`
    with me as (${meSql(await meQuery())}), live as (${liveSql()})
    select (select row_to_json(me) from me) as me, ${allLiveSql()} as live,
      ${topicsSql()} as topics, ${grounderSql()} as grounder,
      (select count(*) from questions where author_id = (select id from me) and status = 'returned')::int as returned,
      coalesce((select json_agg(json_build_object('id', id, 'code', code, 'prompt', prompt, 'admin_note', admin_note)
                order by updated_at desc)
                from questions where author_id = (select id from me) and status = 'dropped'), '[]') as dropped,
      ${queueSql()} as queue,
      exists (
        select 1 from sprints s where s.status = 'paused' and (
          exists (select 1 from assignments a where a.sprint_id = s.id and a.annotator_id = (select id from me))
          or exists (select 1 from sprint_grounders g where g.sprint_id = s.id and g.user_id = (select id from me))
          or exists (select 1 from checks c join questions q on q.id = c.question_id
                     where q.sprint_id = s.id and c.checker_id = (select id from me)))) as paused`;
  const user = annotatorOr(row.me);
  const writing = row.live.find((s) => s.status === "writing") ?? null;
  return { ...row, user, writing, checking: checkingFrom(row.live, row.queue) };
}

export async function writeData() {
  const [row] = await sql<{
    me: SessionUser | null; sprint: LiveSprint | null; topics: TopicView[]; grounder: boolean;
    images: ImageRow[]; videos: VideoRow[]; tagGroups: TagGroupRow[];
  }[]>`
    with me as (${meSql(await meQuery())}), live as (${liveSql()})
    select (select row_to_json(me) from me) as me, ${writingSql()} as sprint,
      ${topicsSql()} as topics, ${grounderSql()} as grounder,
      ${imagesSql()} as images, ${videosSql()} as videos, ${tagGroupsSql()} as "tagGroups"`;
  return { ...row, user: annotatorOr(row.me), videos: withNames(row.videos) };
}

export interface MyQuestionRow {
  id: string;
  code: string;
  prompt: string;
  status: string;
  admin_note: string | null;
  subtype_name: string;
  verifiability: Verifiability;
  sprint_name: string;
  sprint_status: string;
  image: StoredImage;
}

export async function myQuestionsData() {
  const [row] = await sql<{ me: SessionUser | null; questions: MyQuestionRow[] }[]>`
    with me as (${meSql(await meQuery())})
    select (select row_to_json(me) from me) as me, coalesce((
      select json_agg(json_build_object('id', q.id, 'code', q.code, 'prompt', q.prompt, 'status', q.status,
               'admin_note', q.admin_note, 'subtype_name', st.name, 'verifiability', q.verifiability,
               'sprint_name', s.name, 'sprint_status', ${setterStageSql()},
               'image', json_build_object('id', i.id, 'storage', i.storage, 'storage_key', i.storage_key, 'version', i.version))
             order by q.created_at desc)
      from questions q join subtypes st on st.id = q.subtype_id join sprints s on s.id = q.sprint_id
      join images i on i.id = q.image_id
      where q.author_id = (select id from me)), '[]') as questions`;
  return { user: annotatorOr(row.me), questions: row.questions };
}

export async function checkQueueData() {
  const [row] = await sql<{ me: SessionUser | null; live: LiveSprint[]; queue: QueueRow[] }[]>`
    with me as (${meSql(await meQuery())}), live as (${liveSql()})
    select (select row_to_json(me) from me) as me, ${allLiveSql()} as live, ${queueSql()} as queue`;
  annotatorOr(row.me);
  return { checking: checkingFrom(row.live, row.queue) };
}

export async function checkTaskData(checkId: string): Promise<{ task: TaskView | null } & ReturnType<typeof queueFrom>> {
  const [row] = await sql<{ me: SessionUser | null; task: Parameters<typeof taskFrom>[0]; queue: QueueRow[] }[]>`
    with me as (${meSql(await meQuery())}), opened as (${markOpenedSql(checkId)})
    select (select row_to_json(me) from me) as me, ${taskSql(checkId)} as task, ${queueSql()} as queue`;
  annotatorOr(row.me);
  return { task: taskFrom(row.task), ...queueFrom(sameSprint(row.queue, checkId)) };
}

export interface EditQuestion {
  id: string;
  code: string;
  author_id: string;
  assignment_id: number;
  subtype_id: number;
  status: string;
  resolution: string | null;
  admin_note: string | null;
  prompt: string;
  question_type: QuestionType;
  options: Option[];
  correct_option: string;
  verifiability: Verifiability;
  marks: Mark[];
  image_id: string;
  sprint_status: string;
  label: string;
  subtypes: TopicView["subtypes"];
}

export async function editQuestionData(questionId: string) {
  const [row] = await sql<{
    me: SessionUser | null; question: EditQuestion | null; images: ImageRow[]; videos: VideoRow[]; tagGroups: TagGroupRow[];
  }[]>`
    with me as (${meSql(await meQuery())})
    select (select row_to_json(me) from me) as me,
      (select row_to_json(t) from (
        select q.id, q.code, q.author_id, q.assignment_id, q.subtype_id, q.status, q.resolution, q.admin_note,
          q.prompt, q.question_type, q.options, q.correct_option, q.verifiability, q.marks, q.image_id, ${setterStageSql()} as sprint_status,
          coalesce(st.code || ' ' || st.name, c.code || '. ' || c.name || ' (whole type)', 'Any type (expert)') as label,
          ${topicSubtypesSql(sql`q.subtype_id`)} as subtypes
        from questions q join sprints s on s.id = q.sprint_id join assignments a on a.id = q.assignment_id
        left join categories c on c.id = a.category_id left join subtypes st on st.id = a.subtype_id
        where q.id = ${questionId} and q.author_id = (select id from me)) t) as question,
      ${imagesSql()} as images, ${videosSql()} as videos, ${tagGroupsSql()} as "tagGroups"`;
  return { ...row, user: annotatorOr(row.me), videos: withNames(row.videos) };
}

export interface ProgressCategory {
  code: string;
  name: string;
  accepted: number;
  flagged: number;
  returned: number;
  checking: number;
  written: number;
  /** Questions not dropped. */
  total: number;
  /** How many of the category's subtypes they've written in. */
  subtypes: number;
}

export interface ProgressDay {
  /** YYYY-MM-DD, in Dhaka time. */
  day: string;
  written: number;
  checked: number;
}

/** Days count in Dhaka time, where the team works, not the database's UTC. */

/**
 * The signed-in annotator's own work across every sprint: their questions by
 * status and category, the checks they've answered, what they did each day, and
 * the standings' facts, for where they rank.
 */
export async function progressData() {
  const [row] = await sql<({
    me: SessionUser | null;
    status: Record<string, number>;
    categories: ProgressCategory[];
    checks: number;
    activity: ProgressDay[];
    best: { day: string; n: number } | null;
  } & Record<keyof ReturnType<typeof standingsParts>, unknown>)[]>`
    with me as (${meSql(await meQuery())}),
    mine as (select q.* from questions q where q.author_id = (select id from me)),
    w as (select (created_at at time zone ${DAY_ZONE})::date as day, count(*)::int as n
          from mine where status <> 'dropped' group by 1),
    k as (select (c.blind_at at time zone ${DAY_ZONE})::date as day, count(*)::int as n
          from checks c where c.checker_id = (select id from me) and c.blind_at is not null group by 1),
    days as (select generate_series((now() at time zone ${DAY_ZONE})::date - 29, (now() at time zone ${DAY_ZONE})::date,
                                    interval '1 day')::date as day)
    select (select row_to_json(me) from me) as me,
      coalesce((select json_object_agg(status, n) from (select status, count(*)::int as n from mine group by status) s), '{}') as status,
      coalesce((
        select json_agg(c order by c.sort, c.code) from (
          select cat.code, cat.name, cat.sort,
            count(*) filter (where q.status = 'accepted')::int as accepted,
            count(*) filter (where q.status = 'flagged')::int as flagged,
            count(*) filter (where q.status = 'returned')::int as returned,
            count(*) filter (where q.status = 'checking')::int as checking,
            count(*) filter (where q.status = 'written')::int as written,
            count(*)::int as total,
            count(distinct q.subtype_id)::int as subtypes
          from mine q join subtypes st on st.id = q.subtype_id join categories cat on cat.id = st.category_id
          where q.status <> 'dropped'
          group by cat.id) c), '[]') as categories,
      (select count(*)::int from checks c where c.checker_id = (select id from me) and c.blind_choice is not null) as checks,
      (select json_agg(json_build_object('day', to_char(d.day, 'YYYY-MM-DD'),
                'written', coalesce(w.n, 0), 'checked', coalesce(k.n, 0)) order by d.day)
       from days d left join w on w.day = d.day left join k on k.day = d.day) as activity,
      (select json_build_object('day', to_char(coalesce(w.day, k.day), 'YYYY-MM-DD'), 'n', coalesce(w.n, 0) + coalesce(k.n, 0))
       from w full join k on k.day = w.day order by coalesce(w.n, 0) + coalesce(k.n, 0) desc, coalesce(w.day, k.day) desc
       limit 1) as best,
      ${jsonColumns(standingsParts())}`;
  return { ...row, user: annotatorOr(row.me), standings: standingsFrom(revive(row) as typeof row) };
}

// Standings --------------------------------------------------------------------------------

export interface StandingsSprint {
  id: number;
  name: string;
  status: string;
  kind: "standard" | "expert";
  writing_started_at: Date | null;
  writing_deadline: Date | null;
  /** When writing ended, or now while it's still going. */
  writing_end: Date;
  checking_deadline: Date | null;
  /** When verification started, if it has. */
  checking_start: Date | null;
  /** When the sprint closed, or now while checking is still going. */
  checking_end: Date;
}

/** One annotator's facts in one sprint; every list is per (sprint, user). */
export interface StandingsFacts {
  sprints: StandingsSprint[];
  /** in_standings: the admin has them on the rankings. */
  users: { id: string; display_name: string; active: boolean; in_standings: boolean }[];
  targets: { sprint_id: number; user_id: string; target: number }[];
  /** written_at: the questions that count (not rejected); handed_in_at: all of them. */
  written: { sprint_id: number; user_id: string; written_at: Date[]; handed_in_at: Date[]; accepted: number; flagged: number }[];
  checks: {
    sprint_id: number; user_id: string; assigned: number; done_at: (Date | null)[];
    blind: number; matches: number; avg_seconds: number | null;
  }[];
  admin: { sprint_id: number; user_id: string; drops: number; restores: number; sent_back: number; fixed: number }[];
  /**
   * How their accepted questions did against the models: questions with at least one
   * model answer, model answers in all and wrong ones, and the sum over those questions
   * of the share of models that got each one wrong.
   */
  models: { sprint_id: number; user_id: string; questions: number; answered: number; wrong: number; fooled_share: number }[];
  /** In expert sprints: every model's latest usable answer to each accepted MCQ, by setter. */
  expert: (ExpertAnswer & { sprint_id: number; user_id: string })[];
  /** In expert sprints: how each model did on each type before writing started. */
  baselines: (BaselineCell & { sprint_id: number })[];
  /** What the admin set by hand where the record is missing or wrong; nulls are worked out. */
  corrections: {
    sprint_id: number; user_id: string; target: number | null; written_on_time: number | null;
    late_minutes: number | null; rejected: number | null;
    checked_on_time: number | null; checking_late_minutes: number | null; note: string | null;
  }[];
}

/** The sprints the standings cover: every one past setup. */
const SCORED = sql`(select id from sprints where status <> 'setup')`;

/**
 * Everything the standings score, as parts for one statement (see oneStatement):
 * every sprint past setup with its deadlines and when each stage ended, each
 * annotator's targets, when each of their questions was written and each of their
 * checks was finished, and what the admin rejected or sent back (from the audit
 * log, so a question fixed and resubmitted still counts). Prefixed, so a page can
 * add them to its own parts. Read them back with standingsFrom.
 */
export function standingsParts() {
  return {
    st_sprints: sql`
      select id, name, status, kind, writing_started_at, writing_deadline, checking_deadline,
        verification_started_at as checking_start,
        case when writing_ended_at is not null then writing_ended_at
             when status = 'writing' then now()
             when status = 'paused' and paused_from = 'writing' then paused_at
             else coalesce(verification_started_at, closed_at, now()) end as writing_end,
        case when status = 'closed' then closed_at
             when status = 'paused' and paused_from = 'verifying' then paused_at
             else now() end as checking_end
      from sprints where id in ${SCORED} order by id desc`,
    st_users: sql`select id, display_name, active, in_standings from users where role = 'annotator' order by display_name`,
    st_targets: sql`select sprint_id, annotator_id as user_id, sum(target)::int as target
                    from assignments where sprint_id in ${SCORED} group by 1, 2`,
    st_written: sql`
      select q.sprint_id, q.author_id as user_id,
        coalesce(json_agg(q.created_at order by q.created_at) filter (where q.status <> 'dropped'), '[]') as written_at,
        json_agg(q.created_at order by q.created_at) as handed_in_at,
        count(*) filter (where q.status = 'accepted')::int as accepted,
        count(*) filter (where q.status = 'flagged')::int as flagged
      from questions q where q.sprint_id in ${SCORED} group by 1, 2`,
    st_checks: sql`
      select q.sprint_id, c.checker_id as user_id, count(*)::int as assigned,
        json_agg(case when ${COMPLETE} then coalesce(c.judged_at, c.blind_at) end order by coalesce(c.judged_at, c.blind_at)) as done_at,
        count(*) filter (where c.blind_choice is not null)::int as blind,
        count(*) filter (where ${MATCHED})::int as matches,
        round(avg(extract(epoch from (c.blind_at - c.opened_at))) filter (where c.blind_at is not null)::numeric, 1)::float as avg_seconds
      from checks c join questions q on q.id = c.question_id
      where q.sprint_id in ${SCORED} and q.status <> 'dropped' group by 1, 2`,
    st_admin: sql`
      select q.sprint_id, q.author_id as user_id,
        count(*) filter (where l.action = 'question.drop')::int as drops,
        count(*) filter (where l.action = 'question.restore')::int as restores,
        count(*) filter (where l.action = 'question.send_back')::int as sent_back,
        -- Questions the admin fixed in place, once each, and only where the fix changed
        -- something (older fixes didn't record that: compare with the question as it is).
        count(distinct q.id) filter (where l.action in ('question.fix', 'question.review_fix') and coalesce(
          (l.details->>'changed')::boolean,
          (l.details->'before'->>'prompt') is distinct from q.prompt
            or (l.details->'before'->>'correct') is distinct from q.correct_option
            or (l.details->'before'->'options') is distinct from to_jsonb(q.options)))::int as fixed
      from audit_log l join questions q on q.id::text = l.target
      where l.action in ('question.drop', 'question.restore', 'question.send_back', 'question.fix', 'question.review_fix')
        and q.sprint_id in ${SCORED}
      group by 1, 2`,
    // Each model's latest usable answer (no error, a letter picked) to each accepted
    // question that isn't a description, against the setter's answer.
    st_models: sql`
      select sprint_id, author_id as user_id, count(*)::int as questions, sum(answered)::int as answered,
        sum(wrong)::int as wrong, sum(wrong::float / answered)::float as fooled_share
      from (
        select q.id, q.sprint_id, q.author_id, count(*) as answered,
          count(*) filter (where a.chosen_option <> q.correct_option) as wrong
        from questions q
        join (select distinct on (question_id, model_id) question_id, chosen_option from model_answers
              where error is null and chosen_option is not null
              order by question_id, model_id, created_at desc) a on a.question_id = q.id
        where q.sprint_id in ${SCORED} and q.status = 'accepted' and q.question_type <> 'description'
        group by q.id) per_question
      group by 1, 2`,
    st_expert: sql`
      select q.sprint_id, q.author_id as user_id, q.id as question_id, q.code, st.category_id,
        c.code || '. ' || c.name as category, a.model_id, m.name as model, a.chosen_option <> q.correct_option as wrong
      from questions q
      join sprints s on s.id = q.sprint_id and s.kind = 'expert'
      join subtypes st on st.id = q.subtype_id join categories c on c.id = st.category_id
      join (select distinct on (question_id, model_id) question_id, model_id, chosen_option from model_answers
            where error is null and chosen_option is not null
            order by question_id, model_id, created_at desc) a on a.question_id = q.id
      join models m on m.id = a.model_id
      where q.sprint_id in ${SCORED} and q.status = 'accepted' and q.question_type <> 'description'
      order by q.code, m.name`,
    st_baselines: sql`
      select sprint_id, model_id, category_id, answered, correct from expert_baselines
      where sprint_id in ${SCORED} order by sprint_id, model_id, category_id`,
    st_corrections: sql`
      select sprint_id, user_id, target, written_on_time, late_minutes, rejected,
        checked_on_time, checking_late_minutes, note
      from standings_corrections where sprint_id in ${SCORED}`,
  };
}

/** The standings' facts from a result holding standingsParts' columns, timestamps already revived. */
export function standingsFrom(r: Record<keyof ReturnType<typeof standingsParts>, unknown>): StandingsFacts {
  return {
    sprints: r.st_sprints,
    users: r.st_users,
    targets: r.st_targets,
    written: r.st_written,
    checks: r.st_checks,
    admin: r.st_admin,
    models: r.st_models,
    expert: r.st_expert,
    baselines: r.st_baselines,
    corrections: r.st_corrections,
  } as StandingsFacts;
}

/*
 * Live standings without the egress.
 *
 * The standings pages poll a version (standingsVersion, a 32-character hash Postgres
 * works out from every fact the standings show) and only refresh when it changes.
 * The facts themselves are big (a timestamp per question and per check), so this
 * server also keeps the last ones it read with their version: a refresh, or anyone
 * else opening the page, asks Postgres for them again only if the version moved.
 * Everything but the sprints is cached that way; the sprints are a few rows and
 * carry now() (the late clock), so they're always read fresh.
 */

/** The standings' parts that are cached by version: all but the sprints. */
function cachedParts() {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- left out on purpose
  const { st_sprints: _, ...rest } = standingsParts();
  return rest;
}

/**
 * SQL for the standings' version: a hash of every cached part and of the sprints,
 * with each sprint's late clock counted in whole late blocks (capped where the
 * penalty stops growing) in place of now(), so the version moves every
 * lateBlockMinutes while someone could be losing points, and otherwise only when
 * the data does. Rows are hashed in a fixed order, so the same facts always hash
 * the same.
 */
function versionSql(): Fragment {
  const block = RULES.lateBlockMinutes * 60;
  const maxBlocks = Math.ceil(RULES.lateCap / RULES.latePerBlock);
  const blocks = (deadline: Fragment) =>
    sql`case when now() > ${deadline} then least(floor(extract(epoch from now() - ${deadline}) / ${block}::int), ${maxBlocks}::int) end`;
  const parts = {
    ...cachedParts(),
    sprints: sql`
      select id, name, status, writing_started_at, writing_deadline, checking_deadline, verification_started_at,
        writing_ended_at, paused_from, paused_at, closed_at,
        case when writing_ended_at is null and (status = 'writing' or (status = 'paused' and paused_from = 'writing'))
             then ${blocks(sql`writing_deadline`)} end as writing_blocks,
        case when status <> 'closed' and not (status = 'paused' and paused_from = 'verifying')
             then ${blocks(sql`checking_deadline`)} end as checking_blocks
      from sprints where id in ${SCORED}`,
  };
  const hashes = Object.values(parts).map((part) => sql`coalesce((select string_agg(x::text, ',' order by x::text) from (${part}) x), '')`);
  return sql`md5(concat_ws('|', ${hashes.reduce((all, h) => sql`${all}, ${h}`)}))`;
}

/** The last cached parts this server read, with their version. */
let factsCache: { version: string; parts: Record<string, unknown> } | null = null;
/** The last version this server worked out, so pollers share one query every few seconds. */
let versionMemo: { version: Promise<string>; at: number } | null = null;
const VERSION_TTL_MS = 5_000;

/** The standings' version (see versionSql), shared across callers for a few seconds. */
export function standingsVersion(): Promise<string> {
  if (versionMemo && Date.now() - versionMemo.at < VERSION_TTL_MS) return versionMemo.version;
  const version = sql<{ v: string }[]>`select ${versionSql()} as v`.then(([row]) => row.v);
  versionMemo = { version, at: Date.now() };
  version.catch(() => (versionMemo = null));
  return version;
}

/**
 * The standings pages: who's signed in, the standings' facts and their version, in
 * one statement. The cached parts come back only if the version moved since this
 * server last read them. Names are the caller's to hide.
 */
export async function standingsData() {
  const cache = factsCache;
  const known = cache?.version ?? "";
  const cached = Object.entries(cachedParts()).map(
    ([key, part]) =>
      sql`case when (select v from ver) = ${known} then null
               else (select coalesce(json_agg(x), '[]'::json) from (${part}) x) end as ${sql(key)}`,
  );
  const [row] = await sql<Record<string, unknown>[]>`
    with me as (${meSql(await meQuery())}), ver as (select ${versionSql()} as v)
    select (select row_to_json(me) from me) as me, (select v from ver) as version,
      ${jsonColumns({ st_sprints: standingsParts().st_sprints })},
      ${cached.reduce((all, c) => sql`${all}, ${c}`)}`;
  const r = revive(row) as Record<string, unknown>;
  const version = r.version as string;
  versionMemo = { version: Promise.resolve(version), at: Date.now() };
  let parts: Record<string, unknown>;
  if (cache && version === known) {
    parts = cache.parts;
  } else {
    parts = Object.fromEntries(Object.keys(cachedParts()).map((key) => [key, r[key]]));
    factsCache = { version, parts };
  }
  const facts = standingsFrom({ ...parts, st_sprints: r.st_sprints } as Parameters<typeof standingsFrom>[0]);
  return { me: (r.me as SessionUser | null) ?? null, facts, version };
}
