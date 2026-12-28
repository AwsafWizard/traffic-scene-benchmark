import "server-only";
import type { Fragment } from "postgres";
import { sql } from "./db";
import type { QuestionType, Verifiability } from "./engine";
import { fleissKappa, pairwiseAgreement } from "./metrics";
import type { Mark } from "./marks";
import { oneStatement, type Row } from "./one";
import type { Option } from "./questions";
import type { StoredImage } from "./storage";
import type { TraceSource } from "./traces";

/** Days on the activity charts start at midnight here, wherever the database runs. */
export const DAY_ZONE = "Asia/Dhaka";

/**
 * Statistics for the admin. Everything can be scoped to one sprint or taken
 * across all of them (sprintId null).
 */

/**
 * One sprint, as an id or as SQL that yields one (a page's resolved scope, see
 * admin/scope); null means across all sprints.
 */
export type SprintRef = number | Fragment | null;

const scope = (sprintId: SprintRef) => (sprintId ? sql`q.sprint_id = ${sprintId}` : sql`true`);

/** Rows for each part of a loader, as oneStatement returns them. */
type RowsOf<P> = Record<keyof P, Row[]>;

/** SQL for "this check has nothing left to do", mirroring engine.checkComplete. */
export const COMPLETE = sql`(c.blind_choice is not null and (c.judgment is not null or not (
  q.verifiability = 'I' or q.question_type = 'description' or (q.verifiability = 'V' and c.blind_choice <> q.correct_option))))`;

/** SQL for "this checker's blind answer matched the setter's"; on description questions, the checker said so. */
export const MATCHED = sql`(case when q.question_type = 'description' then c.judgment in ('same', 'agree')
  else c.blind_choice = q.correct_option end)`;

export interface StatusCounts {
  written: number;
  checking: number;
  accepted: number;
  flagged: number;
  returned: number;
  dropped: number;
  total: number;
}

function emptyCounts(): StatusCounts {
  return { written: 0, checking: 0, accepted: 0, flagged: 0, returned: 0, dropped: 0, total: 0 };
}

export interface SubtypeStat extends StatusCounts {
  category_code: string;
  category_name: string;
  subtype_id: number;
  code: string;
  name: string;
  verifiability: Verifiability;
  /** Annotators can still write in it. */
  active: boolean;
  /** The built-in Uncategorised subtype. */
  system: boolean;
}

export interface AgreementStats {
  V: { checked: number; matched: number; misread: number; setterMistake: number };
  C: { complete: number; allAgree: number; pairwise: number | null; kappa: number | null };
  I: { complete: number; blindMatchSecond: number; blindMatchThird: number; secondAgreed: number; thirdAllAgree: number; accepted: number };
}

export interface Overview {
  status: StatusCounts;
  byVerifiability: Record<Verifiability, StatusCounts>;
  bySubtype: SubtypeStat[];
  byTag: { group: string; tag: string; accepted: number; flagged: number; total: number }[];
  flagReasons: { reason: string; n: number }[];
  checks: { total: number; complete: number };
  agreement: AgreementStats;
  models: { model: string; answered: number; correct: number }[];
  sampleSize: number;
}

/** The overview's reads, as parts for one statement (see oneStatement). */
export function overviewParts(sprintId: SprintRef) {
  const where = scope(sprintId);
  return {
    ov_status: sql`
      select status, verifiability, count(*)::int as n from questions q where ${where} group by status, verifiability`,

    ov_subtypes: sql`
      select c.code as category_code, c.name as category_name, st.id as subtype_id, st.code, st.name, st.verifiability,
        st.active, st.system,
        count(q.id) filter (where q.status = 'written')::int as written,
        count(q.id) filter (where q.status = 'checking')::int as checking,
        count(q.id) filter (where q.status = 'accepted')::int as accepted,
        count(q.id) filter (where q.status = 'flagged')::int as flagged,
        count(q.id) filter (where q.status = 'returned')::int as returned,
        count(q.id) filter (where q.status = 'dropped')::int as dropped,
        count(q.id) filter (where q.status <> 'dropped')::int as total
      from subtypes st join categories c on c.id = st.category_id
      left join questions q on q.subtype_id = st.id and ${where}
      group by c.code, c.name, c.sort, st.id
      order by c.sort, st.sort, st.code`,

    ov_tags: sql`
      select g.name as group, t.name as tag,
        count(distinct q.id) filter (where q.status = 'accepted')::int as accepted,
        count(distinct q.id) filter (where q.status = 'flagged')::int as flagged,
        count(distinct q.id) filter (where q.status <> 'dropped')::int as total
      from tags t join tag_groups g on g.id = t.group_id
      join image_tags it on it.tag_id = t.id
      join questions q on q.image_id = it.image_id and ${where}
      group by g.name, g.sort, t.name, t.sort order by g.sort, t.sort`,

    ov_flags: sql`
      select coalesce(resolution, 'unknown') as reason, count(*)::int as n from questions q
      where ${where} and status = 'flagged' group by resolution order by n desc`,

    ov_checks: sql`
      select count(*)::int as total, count(*) filter (where ${COMPLETE})::int as complete
      from checks c join questions q on q.id = c.question_id where ${where} and q.status <> 'dropped'`,

    ov_agreement: agreementSql(sprintId),

    ov_models: sql`
      select m.name as model, count(*)::int as answered,
        count(*) filter (where a.chosen_option = q.correct_option)::int as correct
      from (select distinct on (question_id, model_id) * from model_answers where error is null
            order by question_id, model_id, created_at desc) a
      join models m on m.id = a.model_id join questions q on q.id = a.question_id
      where ${where} and q.status <> 'dropped' and q.question_type <> 'description'
      group by m.name order by m.name`,

    ov_sample: sql`
      select count(*)::int as n from model_samples ms join questions q on q.id = ms.question_id where ${where}`,
  };
}

export async function overview(sprintId: SprintRef): Promise<Overview> {
  return overviewFrom(await oneStatement(overviewParts(sprintId)));
}

export function overviewFrom(r: RowsOf<ReturnType<typeof overviewParts>>): Overview {
  const statusRows = r.ov_status as { status: keyof StatusCounts; verifiability: Verifiability; n: number }[];
  const bySubtype = r.ov_subtypes as SubtypeStat[];
  const byTag = r.ov_tags as Overview["byTag"];
  const flagReasons = r.ov_flags as Overview["flagReasons"];
  const checks = r.ov_checks[0] as Overview["checks"];
  const agreement = agreementFrom(r.ov_agreement as AgreementRow[]);
  const models = r.ov_models as Overview["models"];
  const sampleSize = (r.ov_sample[0]?.n ?? 0) as number;
  const status = emptyCounts();
  const byVerifiability = { V: emptyCounts(), C: emptyCounts(), I: emptyCounts() };
  for (const r of statusRows) {
    status[r.status] += r.n;
    byVerifiability[r.verifiability][r.status] += r.n;
    if (r.status !== "dropped") {
      status.total += r.n;
      byVerifiability[r.verifiability].total += r.n;
    }
  }

  return { status, byVerifiability, bySubtype, byTag, flagReasons, checks, agreement, models, sampleSize };
}

type AgreementRow = { question_id: string; verifiability: Verifiability; question_type: QuestionType; correct_option: string;
  status: string; role: string | null; blind_choice: string | null; judgment: string | null };

function agreementSql(sprintId: SprintRef): Fragment {
  return sql`
    select q.id as question_id, q.verifiability, q.question_type, q.correct_option, q.status, c.role, c.blind_choice, c.judgment
    from checks c join questions q on q.id = c.question_id
    where ${scope(sprintId)} and q.status <> 'dropped' and c.blind_choice is not null`;
}

function agreementFrom(rows: AgreementRow[]): AgreementStats {
  const byQuestion = new Map<string, AgreementRow[]>();
  for (const r of rows) byQuestion.set(r.question_id, [...(byQuestion.get(r.question_id) ?? []), r]);

  const stats: AgreementStats = {
    V: { checked: 0, matched: 0, misread: 0, setterMistake: 0 },
    C: { complete: 0, allAgree: 0, pairwise: null, kappa: null },
    I: { complete: 0, blindMatchSecond: 0, blindMatchThird: 0, secondAgreed: 0, thirdAllAgree: 0, accepted: 0 },
  };
  const cItems: string[][] = [];

  for (const checks of byQuestion.values()) {
    const q = checks[0];
    const open = q.question_type === "description";
    if (q.verifiability === "V") {
      const c = checks[0];
      if (open ? c.judgment === "same" : c.blind_choice === q.correct_option) {
        stats.V.checked++;
        stats.V.matched++;
      } else if (c.judgment) {
        stats.V.checked++;
        if (c.judgment === "misread") stats.V.misread++;
        else stats.V.setterMistake++;
      }
    } else if (q.verifiability === "C" && open) {
      // Typed answers aren't categories, so they count toward agreement but not kappa.
      if (checks.length !== 2 || checks.some((c) => !c.judgment)) continue;
      stats.C.complete++;
      if (checks.every((c) => c.judgment === "agree")) stats.C.allAgree++;
    } else if (q.verifiability === "C" && checks.length === 2) {
      stats.C.complete++;
      const ratings = [q.correct_option, checks[0].blind_choice!, checks[1].blind_choice!];
      if (ratings.every((r) => r === ratings[0])) stats.C.allAgree++;
      cItems.push(ratings);
    } else if (q.verifiability === "I") {
      const second = checks.find((c) => c.role === "second");
      const third = checks.find((c) => c.role === "third");
      if (!second?.judgment || !third?.judgment) continue;
      stats.I.complete++;
      // Typed answers have no blind match to count; their judgments below still do.
      if (!open && second.blind_choice === q.correct_option) stats.I.blindMatchSecond++;
      if (!open && third.blind_choice === q.correct_option) stats.I.blindMatchThird++;
      if (second.judgment === "agree") stats.I.secondAgreed++;
      if (third.judgment === "all_agree") stats.I.thirdAllAgree++;
      if (second.judgment === "agree" && third.judgment === "all_agree") stats.I.accepted++;
    }
  }
  stats.C.pairwise = pairwiseAgreement(cItems);
  stats.C.kappa = fleissKappa(cItems);
  return stats;
}

export interface GroundingAgreement {
  /** Both checkers are done and both agree with the setter. */
  agreed: number;
  /** Both checkers are done and at least one doesn't agree with the setter. */
  disagreed: number;
  /** Still with their checkers. */
  waiting: number;
  /** Of those waiting, the ones where one checker is done, by what that checker said. */
  half_agreed: number;
  half_disagreed: number;
}

/**
 * How many of a sprint's C and I questions the setter and both checkers agree on,
 * as it stands now, for the admin to follow while grounding runs. Counted from the
 * checks, not from the questions' status: that also covers V questions (accepted
 * without a check) and what the admin decided afterwards.
 */
export const groundingAgreementSql = (sprintId: SprintRef): Fragment => sql`
    select
      count(*) filter (where done >= 2 and agree = done)::int as agreed,
      count(*) filter (where done >= 2 and agree < done)::int as disagreed,
      count(*) filter (where done < 2 and status = 'checking')::int as waiting,
      count(*) filter (where done = 1 and agree = 1 and status = 'checking')::int as half_agreed,
      count(*) filter (where done = 1 and agree = 0 and status = 'checking')::int as half_disagreed
    from (
      select q.id, q.status, count(*) filter (where ${COMPLETE}) as done,
        count(*) filter (where ${COMPLETE} and case when q.verifiability = 'I' or q.question_type = 'description'
          then c.judgment in ('agree', 'all_agree') else c.blind_choice = q.correct_option end) as agree
      from questions q join checks c on c.question_id = q.id
      where ${scope(sprintId)} and q.verifiability <> 'V' and q.status <> 'dropped'
      group by q.id
    ) t`;

export async function groundingAgreement(sprintId: SprintRef): Promise<GroundingAgreement> {
  const [row] = await sql<GroundingAgreement[]>`${groundingAgreementSql(sprintId)}`;
  return row;
}

// Per annotator ---------------------------------------------------------------------------

export interface AnnotatorRow {
  id: string;
  number: number | null;
  display_name: string;
  username: string;
  active: boolean;
  written: number;
  accepted: number;
  flagged: number;
  checks_total: number;
  checks_done: number;
  blind_answers: number;
  blind_matches: number;
  avg_seconds: number | null;
}

export async function annotatorTable(sprintId: SprintRef): Promise<AnnotatorRow[]> {
  return (await oneStatement({ rows: annotatorTableSql(sprintId) })).rows as AnnotatorRow[];
}

export function annotatorTableSql(sprintId: SprintRef): Fragment {
  const where = scope(sprintId);
  return sql`
    select u.id, u.number, u.display_name, u.username, u.active,
      coalesce(w.written, 0)::int as written, coalesce(w.accepted, 0)::int as accepted, coalesce(w.flagged, 0)::int as flagged,
      coalesce(k.total, 0)::int as checks_total, coalesce(k.done, 0)::int as checks_done,
      coalesce(k.blind, 0)::int as blind_answers, coalesce(k.matches, 0)::int as blind_matches, k.avg_seconds
    from users u
    left join (
      select q.author_id, count(*) filter (where q.status <> 'dropped') as written,
        count(*) filter (where q.status = 'accepted') as accepted, count(*) filter (where q.status = 'flagged') as flagged
      from questions q where ${where} group by q.author_id
    ) w on w.author_id = u.id
    left join (
      select c.checker_id, count(*) as total, count(*) filter (where ${COMPLETE}) as done,
        count(*) filter (where c.blind_choice is not null) as blind,
        count(*) filter (where ${MATCHED}) as matches,
        round(avg(extract(epoch from (c.blind_at - c.opened_at))) filter (where c.blind_at is not null)::numeric, 1)::float as avg_seconds
      from checks c join questions q on q.id = c.question_id where ${where} and q.status <> 'dropped'
      group by c.checker_id
    ) k on k.checker_id = u.id
    where u.role = 'annotator'
    order by u.active desc, u.display_name`;
}

export interface AnnotatorDetail {
  bySubtype: { code: string; name: string; verifiability: Verifiability; written: number; accepted: number; flagged: number }[];
  flagReasons: { reason: string; n: number }[];
  judgments: { judgment: string; n: number }[];
  specials: { choice: string; n: number }[];
  recentReasons: { question_id: string; subtype: string; kind: string; text: string; at: Date }[];
  activity: { day: string; written: number; checked: number }[];
}

export async function annotatorDetail(userId: string, sprintId: SprintRef): Promise<AnnotatorDetail> {
  return annotatorDetailFrom(await oneStatement(annotatorDetailParts(userId, sprintId)));
}

export function annotatorDetailFrom(r: RowsOf<ReturnType<typeof annotatorDetailParts>>): AnnotatorDetail {
  return {
    bySubtype: r.ad_subtypes as AnnotatorDetail["bySubtype"],
    flagReasons: r.ad_flags as AnnotatorDetail["flagReasons"],
    judgments: r.ad_judgments as AnnotatorDetail["judgments"],
    specials: r.ad_specials as AnnotatorDetail["specials"],
    recentReasons: r.ad_reasons as AnnotatorDetail["recentReasons"],
    activity: r.ad_activity as AnnotatorDetail["activity"],
  };
}

/** One annotator's breakdown, as parts for one statement. */
export function annotatorDetailParts(userId: string, sprintId: SprintRef) {
  const where = scope(sprintId);
  return {
    ad_subtypes: sql`
      select st.code, st.name, q.verifiability,
        count(*) filter (where q.status <> 'dropped')::int as written,
        count(*) filter (where q.status = 'accepted')::int as accepted,
        count(*) filter (where q.status = 'flagged')::int as flagged
      from questions q join subtypes st on st.id = q.subtype_id
      where q.author_id = ${userId} and ${where}
      group by st.code, st.name, st.sort, q.verifiability order by st.code`,
    ad_flags: sql`
      select coalesce(resolution, 'unknown') as reason, count(*)::int as n from questions q
      where q.author_id = ${userId} and ${where} and q.status = 'flagged' group by resolution order by n desc`,
    ad_judgments: sql`
      select c.judgment, count(*)::int as n from checks c join questions q on q.id = c.question_id
      where c.checker_id = ${userId} and ${where} and c.judgment is not null group by c.judgment order by n desc`,
    ad_specials: sql`
      select c.blind_choice as choice, count(*)::int as n from checks c join questions q on q.id = c.question_id
      where c.checker_id = ${userId} and ${where} and c.blind_choice in ('none', 'cant_tell') group by c.blind_choice`,
    ad_reasons: sql`
      select * from (
        select q.id as question_id, st.code as subtype, c.judgment as kind, c.judgment_reason as text, c.judged_at as at
        from checks c join questions q on q.id = c.question_id join subtypes st on st.id = q.subtype_id
        where c.checker_id = ${userId} and ${where} and c.judgment_reason is not null
        union all
        select q.id, st.code, c.blind_choice, c.blind_note, c.blind_at
        from checks c join questions q on q.id = c.question_id join subtypes st on st.id = q.subtype_id
        where c.checker_id = ${userId} and ${where} and c.blind_note is not null
      ) r order by at desc limit 25`,
    ad_activity: sql`
      with days as (select generate_series((now() at time zone ${DAY_ZONE})::date - 29, (now() at time zone ${DAY_ZONE})::date,
                                           interval '1 day')::date as day)
      select to_char(d.day, 'YYYY-MM-DD') as day,
        (select count(*)::int from questions q
          where q.author_id = ${userId} and (q.created_at at time zone ${DAY_ZONE})::date = d.day and ${where}) as written,
        (select count(*)::int from checks c join questions q on q.id = c.question_id
          where c.checker_id = ${userId} and (c.blind_at at time zone ${DAY_ZONE})::date = d.day and ${where}) as checked
      from days d order by d.day`,
  };
}

// One question -------------------------------------------------------------------------------

export interface QuestionDetail {
  id: string;
  code: string;
  prompt: string;
  options: Option[];
  correct_option: string;
  status: string;
  resolution: string | null;
  admin_note: string | null;
  admin_reviewed_at: Date | null;
  verifiability: Verifiability;
  question_type: QuestionType;
  marks: Mark[];
  created_at: Date;
  updated_at: Date;
  sprint_id: number;
  sprint_name: string;
  author_id: string;
  author_name: string;
  category: string;
  subtype: string;
  subtype_id: number;
  /** Set while the question sits in Uncategorised: the deleted subtype it came from. */
  former_subtype: string | null;
  uncategorised: boolean;
  image: StoredImage;
  tags: { group: string; tag: string }[];
  in_sample: boolean;
  /** The admin's own blind answer; null until they've given one, and the answers stay hidden till then. */
  admin_choice: string | null;
  /** The admin's typed answer on a description question. */
  admin_note_answer: string | null;
  /** The admin's private star and note (see question_stars). */
  starred: boolean;
  star_note: string | null;
  /** The reasoning trace (see question_traces); null when the question has none. */
  trace: { text: string; source: TraceSource; by: string | null; at: Date } | null;
  checks: {
    id: string;
    checker_name: string;
    role: string | null;
    option_order: string[];
    blind_choice: string | null;
    blind_note: string | null;
    judgment: string | null;
    judgment_reason: string | null;
    odd_one: string | null;
    opened_at: Date | null;
    blind_at: Date | null;
    judged_at: Date | null;
  }[];
  modelAnswers: { id: string; model: string; chosen_option: string | null; raw_output: string | null; source: string; error: string | null; created_at: Date }[];
  /** What each baseliner answered (see server/baseline), in the order they did. */
  baselineAnswers: { user_id: string; name: string; grp: string; chosen_option: string; shown_at: Date; answered_at: Date }[];
  history: { action: string; actor: string | null; details: unknown; created_at: Date }[];
}

export async function questionDetail(id: string): Promise<QuestionDetail | null> {
  return questionDetailFrom(await oneStatement(questionDetailParts(id)));
}

/** One question with everything the admin's question page shows, as parts for one statement. */
export function questionDetailParts(id: string) {
  return {
    qd_question: sql`
      select q.*, s.name as sprint_name, u.display_name as author_name,
        c.code || '. ' || c.name as category, st.code || ' ' || st.name as subtype, st.system as uncategorised,
        i.storage, i.storage_key, i.version,
        exists (select 1 from model_samples ms where ms.question_id = q.id) as in_sample,
        (select aa.choice from admin_answers aa where aa.question_id = q.id) as admin_choice,
        (select aa.note from admin_answers aa where aa.question_id = q.id) as admin_note_answer,
        coalesce((select qs.starred from question_stars qs where qs.question_id = q.id), false) as starred,
        (select qs.note from question_stars qs where qs.question_id = q.id) as star_note,
        (select json_build_object('text', t.trace, 'source', t.source, 'by', tu.display_name, 'at', t.updated_at)
          from question_traces t left join users tu on tu.id = t.updated_by where t.question_id = q.id) as trace
      from questions q join sprints s on s.id = q.sprint_id join users u on u.id = q.author_id
      join subtypes st on st.id = q.subtype_id join categories c on c.id = st.category_id
      join images i on i.id = q.image_id where q.id = ${id}`,
    // Through the question, so it doesn't have to wait for the question's image id.
    qd_tags: sql`
      select g.name as group, t.name as tag from questions q join image_tags it on it.image_id = q.image_id
      join tags t on t.id = it.tag_id join tag_groups g on g.id = t.group_id
      where q.id = ${id} order by g.sort, t.sort`,
    qd_checks: sql`
      select c.id, u.display_name as checker_name, c.role, c.option_order, c.blind_choice, c.blind_note,
        c.judgment, c.judgment_reason, c.odd_one, c.opened_at, c.blind_at, c.judged_at
      from checks c join users u on u.id = c.checker_id where c.question_id = ${id}
      order by c.blind_at nulls last, c.created_at`,
    qd_models: sql`
      select a.id, m.name as model, a.chosen_option, a.raw_output, a.source, a.error, a.created_at
      from model_answers a join models m on m.id = a.model_id where a.question_id = ${id} order by a.created_at desc`,
    qd_baseline: sql`
      select a.user_id, u.display_name as name, b.grp, a.chosen_option, a.shown_at, a.answered_at
      from human_baseline_answers a join human_baseliners b on b.user_id = a.user_id join users u on u.id = a.user_id
      where a.question_id = ${id} and a.chosen_option is not null order by a.answered_at`,
    qd_history: sql`
      select l.action, u.display_name as actor, l.details, l.created_at from audit_log l
      left join users u on u.id = l.actor_id where l.target = ${id} order by l.created_at desc`,
  };
}

export function questionDetailFrom(r: RowsOf<ReturnType<typeof questionDetailParts>>): QuestionDetail | null {
  const q = r.qd_question[0];
  if (!q) return null;
  return {
    ...(q as unknown as QuestionDetail),
    image: { id: q.image_id, storage: q.storage, storage_key: q.storage_key, version: q.version },
    // json_build_object gives the time back as text.
    trace: q.trace ? { ...(q.trace as QuestionDetail["trace"] & object), at: new Date((q.trace as { at: string }).at) } : null,
    tags: r.qd_tags as QuestionDetail["tags"],
    checks: r.qd_checks as QuestionDetail["checks"],
    modelAnswers: r.qd_models as QuestionDetail["modelAnswers"],
    baselineAnswers: r.qd_baseline as QuestionDetail["baselineAnswers"],
    history: r.qd_history as QuestionDetail["history"],
  };
}
