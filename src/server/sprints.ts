import "server-only";
import { audit } from "./audit";
import type { Fragment } from "postgres";
import { sql } from "./db";
import { drawCheckers } from "./draw";
import { optionOrder, shuffled, type QuestionType, type Verifiability } from "./engine";
import type { Option } from "./questions";

/**
 * A sprint goes setup → writing → verifying → closed.
 *
 *   setup      the admin assigns topics and targets; annotators see nothing yet
 *   writing    annotators write questions on their topics
 *   verifying  writing is locked; every question is with its checkers
 *   closed     finished; read-only
 *
 * A sprint that is writing or verifying is "live". Only one can be writing at a
 * time; any number can be verifying, next to each other and to the one being written.
 *
 * A writing or verifying sprint can be paused (status `paused`, with the stage
 * kept in `paused_from`). A paused sprint isn't live, so annotators can't see,
 * write or check in it. Resuming puts it back in its stage; one paused during
 * writing has to wait until no other sprint is being written.
 *
 * An expert sprint (kind `expert`) runs the same stages, but nobody gets a topic:
 * each expert gets an open one (no type, no subtype) and writes the sprint's quota of
 * questions on any subtype. Writing starting freezes how every model has done on every
 * type so far (expert_baselines): the standings pay for each model a question fools
 * by that model's accuracy on the question's type.
 */

export type SprintStatus = "setup" | "writing" | "paused" | "verifying" | "closed";
export type PausableStage = "writing" | "verifying";
export type SprintKind = "standard" | "expert";

export interface Sprint {
  id: number;
  name: string;
  status: SprintStatus;
  kind: SprintKind;
  /** In an expert sprint, how many questions each expert writes; null otherwise. */
  expert_quota: number | null;
  model_sample_pct: number;
  created_at: Date;
  writing_started_at: Date | null;
  verification_started_at: Date | null;
  closed_at: Date | null;
  /** When writing should be done by. Verification starting ends writing. */
  writing_deadline: Date | null;
  /** When checking should be done by. Closing the sprint ends checking. */
  checking_deadline: Date | null;
  /** When the admin stopped writing (or verification started); setters can't write after it. */
  writing_ended_at: Date | null;
  /** How many questions were written (not rejected) when writing stopped. */
  writing_ended_count: number | null;
  /** The stage a paused sprint goes back to when resumed; null unless paused. */
  paused_from: PausableStage | null;
  paused_at: Date | null;
}

export interface Assignment {
  id: number;
  sprint_id: number;
  annotator_id: string;
  annotator_name: string;
  /** Null for an expert's open topic: any subtype. */
  category_id: number | null;
  category_code: string | null;
  category_name: string | null;
  subtype_id: number | null;
  subtype_code: string | null;
  subtype_name: string | null;
  target: number;
  /** Questions written, not counting dropped ones. */
  written: number;
  accepted: number;
  flagged: number;
  checking: number;
  /** Questions filed under this topic whose subtype it doesn't cover (moved there by the admin, with no topic of the setter's to go to). */
  off_topic: number;
}

export type Result = { ok: true } | { ok: false; error: string };
const fail = (error: string): Result => ({ ok: false, error });

/**
 * A sprint's stage as the setters see it, for a query with the sprint as `s`: a
 * sprint whose writing the admin stopped is 'writing_stopped', so nothing that
 * lets setters write or change written questions (which all ask for 'writing')
 * lets them in.
 */
export const setterStageSql = (): Fragment =>
  sql`case when s.status = 'writing' and s.writing_ended_at is not null then 'writing_stopped' else s.status end`;

/** Questions written and still in (not rejected) in a sprint, for the count kept when writing stops. */
const writtenCountSql = (sprintId: number): Fragment =>
  sql`(select count(*)::int from questions where sprint_id = ${sprintId} and status <> 'dropped')`;

/** The sprint being written: at most one (the sprints_one_writing index). */
export const writingSprintSql = (): Fragment => sql`select * from sprints where status = 'writing'`;

export async function writingSprint(): Promise<Sprint | null> {
  const [row] = await sql<Sprint[]>`${writingSprintSql()}`;
  return row ?? null;
}

export type SprintListRow = Sprint & { questions: number; assignments: number };

export async function listSprints(): Promise<SprintListRow[]> {
  return sql<SprintListRow[]>`${listSprintsSql()}`;
}

export const listSprintsSql = (): Fragment => sql`
    select s.*,
      (select count(*)::int from questions q where q.sprint_id = s.id and q.status <> 'dropped') as questions,
      (select count(*)::int from assignments a where a.sprint_id = s.id) as assignments
    from sprints s order by s.id desc`;

export const getSprintSql = (id: number): Fragment => sql`select * from sprints where id = ${id}`;

export async function getSprint(id: number): Promise<Sprint | null> {
  const [row] = await sql<Sprint[]>`${getSprintSql(id)}`;
  return row ?? null;
}

export async function sprintAssignments(sprintId: number, annotatorId?: string): Promise<Assignment[]> {
  return sql<Assignment[]>`${sprintAssignmentsSql(sprintId, annotatorId)}`;
}

export const sprintAssignmentsSql = (sprintId: number, annotatorId?: string): Fragment => sql`
    select a.id, a.sprint_id, a.annotator_id, u.display_name as annotator_name,
      a.category_id, c.code as category_code, c.name as category_name,
      a.subtype_id, st.code as subtype_code, st.name as subtype_name, a.target,
      count(q.id) filter (where q.status <> 'dropped')::int as written,
      count(q.id) filter (where q.status = 'accepted')::int as accepted,
      count(q.id) filter (where q.status = 'flagged')::int as flagged,
      count(q.id) filter (where q.status = 'checking')::int as checking,
      count(q.id) filter (where q.status <> 'dropped' and not (a.category_id is null or q.subtype_id = a.subtype_id
        or (a.subtype_id is null and qs.category_id = a.category_id)))::int as off_topic
    from assignments a
    join users u on u.id = a.annotator_id
    left join categories c on c.id = a.category_id
    left join subtypes st on st.id = a.subtype_id
    left join questions q on q.assignment_id = a.id
    left join subtypes qs on qs.id = q.subtype_id
    where a.sprint_id = ${sprintId} and ${annotatorId ? sql`a.annotator_id = ${annotatorId}` : sql`true`}
    group by a.id, u.display_name, c.code, c.name, c.sort, st.code, st.name, st.sort
    order by c.sort nulls first, c.code nulls first, st.sort nulls first, u.display_name`;

const validQuota = (n: number) => Number.isInteger(n) && n >= 1 && n <= 100;
const quotaError = "Questions per expert is a whole number from 1 to 100.";

/**
 * A new sprint. An expert sprint has a quota (questions per expert) in place of
 * targets, and every one of its multiple-choice questions goes to the models (a
 * 100% sample), since that is all it is scored on.
 */
export async function createSprint(
  adminId: string,
  name: string,
  samplePct: number,
  expert: { quota: number } | null = null,
): Promise<Result & { id?: number }> {
  if (!name.trim()) return fail("Give the sprint a name.");
  if (expert && !validQuota(expert.quota)) return fail(quotaError);
  if (!expert && !(samplePct >= 1 && samplePct <= 100)) return fail("The model-check sample is 1–100%.");
  const pct = expert ? 100 : Math.round(samplePct);
  const [row] = await sql<{ id: number }[]>`
    insert into sprints (name, model_sample_pct, kind, expert_quota)
    values (${name.trim()}, ${pct}, ${expert ? "expert" : "standard"}, ${expert?.quota ?? null}) returning id`;
  await audit(adminId, "sprint.create", row.id, { name, kind: expert ? "expert" : "standard", quota: expert?.quota ?? null });
  return { ok: true, id: row.id };
}

/** Renames a sprint and sets its sample, or for an expert sprint its quota, which every expert's target follows. */
export async function updateSprint(adminId: string, id: number, name: string, samplePct: number, quota?: number): Promise<Result> {
  if (!name.trim()) return fail("Give the sprint a name.");
  const sprint = await getSprint(id);
  if (!sprint) return fail("Sprint not found.");
  if (sprint.kind === "expert") {
    const q = quota ?? sprint.expert_quota!;
    if (!validQuota(q)) return fail(quotaError);
    if (q !== sprint.expert_quota && sprint.status !== "setup" && stageOf(sprint) !== "writing") {
      return fail("Questions per expert can only change before verification starts.");
    }
    await sql.begin(async (tx) => {
      await tx`update sprints set name = ${name.trim()}, expert_quota = ${q} where id = ${id}`;
      await tx`update assignments set target = ${q} where sprint_id = ${id}`;
      await audit(adminId, "sprint.update", id, { name, quota: q }, tx);
    });
    return { ok: true };
  }
  if (!(samplePct >= 1 && samplePct <= 100)) return fail("The model-check sample is 1–100%.");
  await sql`update sprints set name = ${name.trim()}, model_sample_pct = ${Math.round(samplePct)} where id = ${id}`;
  await audit(adminId, "sprint.update", id, { name, samplePct });
  return { ok: true };
}

/** Sets or clears the two stage deadlines. Either can be null. */
export async function setSprintDeadlines(
  adminId: string,
  id: number,
  writing: Date | null,
  checking: Date | null,
): Promise<Result> {
  const sprint = await getSprint(id);
  if (!sprint || sprint.status === "closed") return fail("Deadlines can only be set before the sprint closes.");
  for (const d of [writing, checking]) if (d && Number.isNaN(d.getTime())) return fail("That isn't a valid date and time.");
  if (writing && checking && checking < writing) return fail("The checking deadline comes before the writing one.");
  await sql`update sprints set writing_deadline = ${writing}, checking_deadline = ${checking} where id = ${id}`;
  await audit(adminId, "sprint.deadlines", id, { writing, checking });
  return { ok: true };
}

export async function addAssignment(
  adminId: string,
  sprintId: number,
  input: { annotatorId: string; categoryId: number | null; subtypeId: number | null; target: number },
): Promise<Result> {
  const sprint = await getSprint(sprintId);
  if (!sprint || !["setup", "writing"].includes(sprint.status)) {
    return fail("Topics can only be assigned while the sprint is being set up or written.");
  }
  const [annotator] = await sql`select 1 from users where id = ${input.annotatorId} and role = 'annotator' and active`;
  if (!annotator) return fail("Pick an active annotator.");
  if (await isGrounder(sprintId, input.annotatorId)) {
    return fail("That person is a grounder in this sprint: they only check, so they can't be given a topic here.");
  }
  if (sprint.kind === "expert") {
    // One open topic per expert, with the sprint's quota as its target.
    const [row] = await sql<{ id: number }[]>`
      insert into assignments (sprint_id, annotator_id, category_id, subtype_id, target)
      select ${sprintId}, ${input.annotatorId}, null, null, ${sprint.expert_quota!}
      where not exists (select 1 from assignments where sprint_id = ${sprintId} and annotator_id = ${input.annotatorId})
      returning id`;
    if (!row) return fail("That person is already an expert in this sprint.");
    await audit(adminId, "assignment.add", row.id, { sprintId, annotatorId: input.annotatorId, expert: true });
    return { ok: true };
  }
  if (!Number.isInteger(input.target) || input.target < 1 || input.target > 10000) return fail("Target is a whole number from 1.");
  if (input.categoryId === null) return fail("Pick a type.");
  const [category] = await sql`select 1 from categories where id = ${input.categoryId}`;
  if (!category) return fail("Pick a type.");
  if (input.subtypeId) {
    const [subtype] = await sql`select 1 from subtypes where id = ${input.subtypeId} and category_id = ${input.categoryId}`;
    if (!subtype) return fail("That subtype isn't in the chosen type.");
  }
  const [dupe] = await sql`
    select 1 from assignments where sprint_id = ${sprintId} and annotator_id = ${input.annotatorId}
      and category_id = ${input.categoryId} and subtype_id is not distinct from ${input.subtypeId}`;
  if (dupe) return fail("That annotator already has this topic.");

  const [row] = await sql<{ id: number }[]>`
    insert into assignments (sprint_id, annotator_id, category_id, subtype_id, target)
    values (${sprintId}, ${input.annotatorId}, ${input.categoryId}, ${input.subtypeId}, ${input.target})
    returning id`;
  await audit(adminId, "assignment.add", row.id, { sprintId, ...input });
  return { ok: true };
}

export async function updateAssignmentTarget(adminId: string, assignmentId: number, target: number): Promise<Result> {
  if (!Number.isInteger(target) || target < 1 || target > 10000) return fail("Target is a whole number from 1.");
  const [row] = await sql<{ id: number }[]>`
    update assignments a set target = ${target} from sprints s
    where a.id = ${assignmentId} and s.id = a.sprint_id and s.kind = 'standard' returning a.id`;
  if (!row) return fail("In an expert sprint everyone writes the same number of questions: change it in the sprint's settings.");
  await audit(adminId, "assignment.target", assignmentId, { target });
  return { ok: true };
}

export async function removeAssignment(adminId: string, assignmentId: number): Promise<Result> {
  const [used] = await sql`select 1 from questions where assignment_id = ${assignmentId}`;
  if (used) return fail("Questions have been written on this topic, so it can't be removed.");
  await sql`delete from assignments where id = ${assignmentId}`;
  await audit(adminId, "assignment.remove", assignmentId);
  return { ok: true };
}

export async function startWriting(adminId: string, sprintId: number): Promise<Result> {
  const sprint = await getSprint(sprintId);
  if (sprint?.status !== "setup") return fail("Only a sprint being set up can start writing.");
  const writing = await writingSprint();
  if (writing) return fail(`“${writing.name}” is still being written. Start its verification or pause it first.`);
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from assignments where sprint_id = ${sprintId}`;
  if (n === 0) return fail(sprint.kind === "expert" ? "Add at least one expert first." : "Assign at least one topic first.");
  await sql.begin(async (tx) => {
    await tx`update sprints set status = 'writing', writing_started_at = now() where id = ${sprintId}`;
    if (sprint.kind === "expert") {
      await tx`delete from expert_baselines where sprint_id = ${sprintId}`;
      await tx`${expertBaselineInsertSql(sprintId)}`;
    }
    await audit(adminId, "sprint.start_writing", sprintId, undefined, tx);
  });
  return { ok: true };
}

/**
 * Freezes how each model has done on each type so far, for an expert sprint: every
 * accepted multiple-choice question in the other sprints, each model's latest usable
 * answer (the same answers the standings count).
 */
const expertBaselineInsertSql = (sprintId: number): Fragment => sql`
    insert into expert_baselines (sprint_id, model_id, category_id, answered, correct)
    select ${sprintId}, a.model_id, st.category_id, count(*)::int,
      count(*) filter (where a.chosen_option = q.correct_option)::int
    from questions q
    join subtypes st on st.id = q.subtype_id
    join (select distinct on (question_id, model_id) question_id, model_id, chosen_option from model_answers
          where error is null and chosen_option is not null
          order by question_id, model_id, created_at desc) a on a.question_id = q.id
    where q.sprint_id <> ${sprintId} and q.status = 'accepted' and q.question_type <> 'description'
    group by a.model_id, st.category_id`;

export interface BaselineRow {
  model_id: number;
  model: string;
  category_id: number;
  category_code: string;
  category_name: string;
  answered: number;
  correct: number;
}

/** An expert sprint's frozen baseline, with names, for the admin. */
export const expertBaselineSql = (sprintId: number): Fragment => sql`
    select b.model_id, m.name as model, b.category_id, c.code as category_code, c.name as category_name, b.answered, b.correct
    from expert_baselines b join models m on m.id = b.model_id join categories c on c.id = b.category_id
    where b.sprint_id = ${sprintId} order by c.sort, c.code, m.sort, m.name`;

/**
 * Stops writing now, however many questions are in: setters can no longer write or
 * change written questions. The sprint stays in its writing stage, so the team and
 * checkers can still be set up, and keeps how many questions were in at this moment.
 */
export async function stopWriting(adminId: string, sprintId: number): Promise<Result & { count?: number }> {
  const [row] = await sql<{ count: number }[]>`
    update sprints set writing_ended_at = now(), writing_ended_count = ${writtenCountSql(sprintId)}
    where id = ${sprintId} and status = 'writing' and writing_ended_at is null
    returning writing_ended_count as count`;
  if (!row) return fail("Only a sprint that is being written can have writing stopped.");
  await audit(adminId, "sprint.stop_writing", sprintId, { questions: row.count });
  return { ok: true, count: row.count };
}

/** Undoes stopWriting, until verification starts. */
export async function reopenWriting(adminId: string, sprintId: number): Promise<Result> {
  const [row] = await sql<{ at: Date; count: number }[]>`
    update sprints s set writing_ended_at = null, writing_ended_count = null
    from (select writing_ended_at as at, writing_ended_count as count from sprints where id = ${sprintId}) old
    where s.id = ${sprintId} and s.status = 'writing' and s.writing_ended_at is not null
    returning old.at, old.count`;
  if (!row) return fail("Writing can only be reopened while it is stopped and verification hasn't started.");
  await audit(adminId, "sprint.reopen_writing", sprintId, { stoppedAt: row.at, questions: row.count });
  return { ok: true };
}

/**
 * Gives every unchecked question in the sprint its subtype's current V/C/I.
 *
 * A question copies its subtype's verifiability when it's written and keeps it,
 * so changing a subtype on the Taxonomy page doesn't reach questions already
 * written. Until checking starts that's safe to bring in line, which this does.
 * Questions in Uncategorised keep theirs. Each change goes in the question's
 * history. Checkers already drawn for a question that became V stay recorded
 * but aren't used, since V questions aren't checked.
 */
export async function syncWrittenVerifiability(adminId: string, sprintId: number): Promise<Result & { changed?: number }> {
  const sprint = await getSprint(sprintId);
  const stage = sprint?.status === "paused" ? sprint.paused_from : sprint?.status;
  if (stage !== "setup" && stage !== "writing") {
    return fail("Only questions not yet sent for checking can be updated, so this works only before verification starts.");
  }
  return sql.begin(async (tx) => {
    const changed = await tx<{ id: string; was: Verifiability; now: Verifiability }[]>`
      with old as (
        select q.id, q.verifiability as was, st.verifiability as now
        from questions q join subtypes st on st.id = q.subtype_id
        where q.sprint_id = ${sprintId} and q.status = 'written' and not st.system and q.verifiability <> st.verifiability
        for update of q
      )
      update questions q set verifiability = old.now, updated_at = now()
      from old where q.id = old.id
      returning q.id, old.was, old.now`;
    if (changed.length) {
      await tx`insert into audit_log (actor_id, action, target, details)
               select ${adminId}, 'question.sync_verifiability', id, jsonb_build_object('from', was, 'to', now)
               from jsonb_to_recordset(${tx.json(changed)}) as r(id text, was text, now text)`;
    }
    await audit(adminId, "sprint.sync_verifiability", sprintId, { changed: changed.length }, tx);
    return { ok: true, changed: changed.length } as Result;
  });
}

// Grounders ----------------------------------------------------------------------

/**
 * A grounder only checks in the sprint they were added to: they can't be given a
 * topic there, and don't see the Write page while it's live, unless they have a
 * topic in another live sprint. Adding a grounder also puts them on the sprint's
 * grounding team.
 */
export interface SprintGrounder {
  id: string;
  display_name: string;
}

export async function sprintGrounders(sprintId: number): Promise<SprintGrounder[]> {
  return sql<SprintGrounder[]>`${sprintGroundersSql(sprintId)}`;
}

export const sprintGroundersSql = (sprintId: number): Fragment => sql`
    select u.id, u.display_name
    from sprint_grounders g join users u on u.id = g.user_id
    where g.sprint_id = ${sprintId} order by u.display_name`;

export async function isGrounder(sprintId: number, userId: string): Promise<boolean> {
  const [row] = await sql`select 1 from sprint_grounders where sprint_id = ${sprintId} and user_id = ${userId}`;
  return Boolean(row);
}

/**
 * Whether a person only checks in the live sprints, so has nothing to write: a
 * grounder in one of them, with no topic in any. `userId` is an SQL expression.
 */
export const groundsOnlySql = (userId: Fragment): Fragment => sql`(
    exists (select 1 from sprint_grounders g join sprints s on s.id = g.sprint_id
            where g.user_id = ${userId} and s.status in ('writing', 'verifying'))
    and not exists (select 1 from assignments a join sprints s on s.id = a.sprint_id
            where a.annotator_id = ${userId} and s.status in ('writing', 'verifying')))`;

export async function groundsOnly(userId: string): Promise<boolean> {
  const [row] = await sql<{ only: boolean }[]>`select ${groundsOnlySql(sql`${userId}::uuid`)} as only`;
  return row.only;
}

export async function addSprintGrounder(adminId: string, sprintId: number, userId: string): Promise<Result> {
  const sprint = await getSprint(sprintId);
  if (!sprint || sprint.status === "closed") return fail("Grounders can only be added before the sprint closes.");
  const [person] = await sql`select 1 from users where id = ${userId} and role = 'annotator' and active`;
  if (!person) return fail("Pick an active annotator.");
  const [topic] = await sql`select 1 from assignments where sprint_id = ${sprintId} and annotator_id = ${userId}`;
  if (topic) return fail("That person has a topic in this sprint. Remove it first to make them a grounder here.");
  await sql.begin(async (tx) => {
    await tx`insert into sprint_grounders (sprint_id, user_id) values (${sprintId}, ${userId}) on conflict do nothing`;
    await tx`insert into sprint_team (sprint_id, user_id) values (${sprintId}, ${userId}) on conflict do nothing`;
  });
  await audit(adminId, "sprint.add_grounder", sprintId, { userId });
  return { ok: true };
}

export async function removeSprintGrounder(adminId: string, sprintId: number, userId: string): Promise<Result> {
  const [slot] = await sql`
    select 1 from question_checkers qc join questions q on q.id = qc.question_id
    where q.sprint_id = ${sprintId} and qc.checker_id = ${userId}`;
  if (slot) return fail("They're a checker on questions in this sprint. Give those to someone else first.");
  const [check] = await sql`
    select 1 from checks c join questions q on q.id = c.question_id
    where q.sprint_id = ${sprintId} and c.checker_id = ${userId}`;
  if (check) return fail("They've already been given checks in this sprint, so they stay.");
  await sql.begin(async (tx) => {
    await tx`delete from sprint_grounders where sprint_id = ${sprintId} and user_id = ${userId}`;
    await tx`delete from sprint_team where sprint_id = ${sprintId} and user_id = ${userId}`;
  });
  await audit(adminId, "sprint.remove_grounder", sprintId, { userId });
  return { ok: true };
}

// The grounding team and question checkers -----------------------------------------

/** The stage a sprint is in, looking through a pause. */
const stageOf = (s: Pick<Sprint, "status" | "paused_from">) => (s.status === "paused" ? s.paused_from : s.status);

export interface TeamMember {
  id: string;
  display_name: string;
  grounder: boolean;
  /** Questions they're a checker on in this sprint. */
  questions: number;
}

/** The people who check in this sprint, chosen by the admin. */
export async function sprintTeam(sprintId: number): Promise<TeamMember[]> {
  return sql<TeamMember[]>`${sprintTeamSql(sprintId)}`;
}

export const sprintTeamSql = (sprintId: number): Fragment => sql`
    select u.id, u.display_name,
      exists (select 1 from sprint_grounders g where g.sprint_id = t.sprint_id and g.user_id = u.id) as grounder,
      (select count(*)::int from question_checkers qc join questions q on q.id = qc.question_id
        where q.sprint_id = t.sprint_id and qc.checker_id = u.id) as questions
    from sprint_team t join users u on u.id = t.user_id
    where t.sprint_id = ${sprintId} order by u.display_name`;

/**
 * Sets the grounding team to exactly these people. Taking someone off it before
 * verification also takes them off the questions they were drawn for (draw
 * again, or pick someone for those). During verification, someone with checks
 * still to answer can't be taken off: give those questions to someone else first.
 */
export async function setSprintTeam(adminId: string, sprintId: number, userIds: string[]): Promise<Result> {
  const sprint = await getSprint(sprintId);
  if (!sprint || sprint.status === "closed") return fail("The team can only be changed before the sprint closes.");
  const ids = [...new Set(userIds.filter(Boolean))];
  const people = ids.length
    ? await sql<{ id: string }[]>`select id from users where id = any(${ids}::uuid[]) and role = 'annotator' and active`
    : [];
  if (people.length !== ids.length) return fail("Pick active annotators only.");
  const current = (await sql<{ user_id: string }[]>`select user_id from sprint_team where sprint_id = ${sprintId}`).map((r) => r.user_id);
  const leaving = current.filter((id) => !ids.includes(id));
  const joining = ids.filter((id) => !current.includes(id));

  return sql.begin(async (tx) => {
    if (leaving.length && stageOf(sprint) === "verifying") {
      const busy = await tx<{ display_name: string; n: number }[]>`
        select u.display_name, count(*)::int as n from checks c
        join questions q on q.id = c.question_id join users u on u.id = c.checker_id
        where q.sprint_id = ${sprintId} and c.checker_id = any(${leaving}::uuid[]) and c.blind_choice is null
        group by u.display_name order by u.display_name`;
      if (busy.length) {
        return fail(`${busy.map((b) => `${b.display_name} (${b.n})`).join(", ")} still ${busy.length === 1 ? "has" : "have"} checks to answer. Give those questions to someone else first.`);
      }
    }
    let unassigned = 0;
    if (leaving.length) {
      if (stageOf(sprint) !== "verifying") {
        const dropped = await tx`
          delete from question_checkers qc using questions q
          where q.id = qc.question_id and q.sprint_id = ${sprintId} and qc.checker_id = any(${leaving}::uuid[])
          returning qc.question_id`;
        unassigned = dropped.length;
      }
      await tx`delete from sprint_team where sprint_id = ${sprintId} and user_id = any(${leaving}::uuid[])`;
    }
    if (joining.length) {
      await tx`insert into sprint_team (sprint_id, user_id) select ${sprintId}, unnest(${joining}::uuid[]) on conflict do nothing`;
    }
    await audit(adminId, "sprint.set_team", sprintId, { joining, leaving, unassigned }, tx);
    return { ok: true } as Result;
  });
}

/**
 * Gives every written C and I question two checkers from the team, at random but
 * balanced, never its own setter. V questions aren't checked. With `onlyMissing`,
 * questions keep the checkers they have and only empty slots are filled (for
 * questions written, or people taken off the team, since the last draw).
 */
export async function drawSprintCheckers(adminId: string, sprintId: number, { onlyMissing = false } = {}): Promise<Result & { drawn?: number }> {
  const sprint = await getSprint(sprintId);
  if (sprint?.status !== "writing") return fail("Checkers are drawn while the sprint is in its writing stage.");
  const team = (await sql<{ id: string }[]>`
    select t.user_id as id from sprint_team t join users u on u.id = t.user_id
    where t.sprint_id = ${sprintId} and u.active`).map((r) => r.id);
  if (team.length < 2) return fail("Pick the grounding team first: at least two people.");

  const questions = await sql<{ id: string; author_id: string; code: string; checkers: string[] }[]>`
    select q.id, q.author_id, q.code,
      coalesce((select array_agg(qc.checker_id order by qc.slot) from question_checkers qc where qc.question_id = q.id), '{}') as checkers
    from questions q
    where q.sprint_id = ${sprintId} and q.status = 'written' and q.verifiability <> 'V'`;
  if (questions.length === 0) return fail("No C or I questions have been written yet.");
  const todo = onlyMissing ? questions.filter((q) => q.checkers.length < 2) : questions;
  if (todo.length === 0) return { ok: true, drawn: 0 };

  const result = drawCheckers(
    todo.map((q) => ({ id: q.id, authorId: q.author_id, keep: onlyMissing ? q.checkers.filter((c) => team.includes(c)) : [] })),
    team,
    {
      // Balance against the checks people keep on the questions not being drawn.
      load: onlyMissing
        ? questions.filter((q) => q.checkers.length >= 2).flatMap((q) => q.checkers).reduce((m, id) => m.set(id, (m.get(id) ?? 0) + 1), new Map<string, number>())
        : undefined,
    },
  );
  if (!result.ok) return fail(`Question ${questions.find((q) => q.id === result.questionId)?.code ?? ""}: ${result.error}`);
  const rows = result.slots.flatMap((s) => s.checkerIds.map((checker_id, i) => ({ question_id: s.questionId, slot: i + 1, checker_id })));

  await sql.begin(async (tx) => {
    await tx`delete from question_checkers where question_id = any(${todo.map((q) => q.id)}::uuid[])`;
    await tx`insert into question_checkers (question_id, slot, checker_id)
             select question_id, slot, checker_id
             from jsonb_to_recordset(${tx.json(rows)}) as r(question_id uuid, slot int, checker_id uuid)`;
    await audit(adminId, "sprint.draw_checkers", sprintId, { questions: todo.length, onlyMissing, team: team.length }, tx);
  });
  return { ok: true, drawn: todo.length };
}

export interface GroundingRow {
  id: string;
  code: string;
  author_id: string;
  author_name: string;
  subtype_code: string;
  verifiability: Verifiability;
  status: string;
  checkers: { slot: number; id: string; name: string; answered: boolean }[];
}

/** Every C and I question in the sprint with its checkers, for the admin to review and change. */
export async function sprintGroundingRows(sprintId: number): Promise<GroundingRow[]> {
  return sql<GroundingRow[]>`${sprintGroundingRowsSql(sprintId)}`;
}

export const sprintGroundingRowsSql = (sprintId: number): Fragment => sql`
    select q.id, q.code, q.author_id, a.display_name as author_name, st.code as subtype_code, q.verifiability, q.status,
      coalesce((
        select json_agg(json_build_object('slot', qc.slot, 'id', u.id, 'name', u.display_name,
          'answered', exists (select 1 from checks c where c.question_id = q.id and c.checker_id = qc.checker_id and c.blind_choice is not null))
          order by qc.slot)
        from question_checkers qc join users u on u.id = qc.checker_id where qc.question_id = q.id
      ), '[]') as checkers
    from questions q
    join users a on a.id = q.author_id
    join subtypes st on st.id = q.subtype_id
    where q.sprint_id = ${sprintId} and q.verifiability <> 'V' and q.status <> 'dropped'
    order by q.code`;

/**
 * The admin picking a question's checker by hand: someone on the team who didn't
 * write it. During verification the question's check moves with the slot, as
 * long as the old checker hasn't answered it yet.
 */
export async function setQuestionChecker(adminId: string, questionId: string, slot: number, checkerId: string): Promise<Result> {
  if (slot !== 1 && slot !== 2) return fail("Bad slot.");
  return sql.begin(async (tx) => {
    const [q] = await tx<{ sprint_id: number; author_id: string; status: SprintStatus; paused_from: PausableStage | null; verifiability: Verifiability; q_status: string }[]>`
      select q.sprint_id, q.author_id, s.status, s.paused_from, q.verifiability, q.status as q_status
      from questions q join sprints s on s.id = q.sprint_id where q.id = ${questionId} for update of q`;
    if (!q) return fail("No such question.");
    const stage = stageOf(q);
    if (stage !== "writing" && stage !== "verifying") return fail("Checkers can only be changed while the sprint is being written or verified.");
    if (q.verifiability === "V") return fail("V questions aren't checked.");
    if (checkerId === q.author_id) return fail("That person wrote this question, so they can't check it.");
    const [current] = await tx<{ checker_id: string }[]>`
      select checker_id from question_checkers where question_id = ${questionId} and slot = ${slot}`;
    if (current?.checker_id === checkerId) return { ok: true } as Result;
    const [member] = await tx`select 1 from sprint_team where sprint_id = ${q.sprint_id} and user_id = ${checkerId}`;
    if (!member) return fail("Pick someone on this sprint's grounding team.");
    const [active] = await tx`select 1 from users where id = ${checkerId} and active`;
    if (!active) return fail("That account is revoked.");
    const [other] = await tx`select 1 from question_checkers where question_id = ${questionId} and slot <> ${slot} and checker_id = ${checkerId}`;
    if (other) return fail("That person is already this question's other checker.");

    const [check] = current
      ? await tx<{ id: string; blind_choice: string | null }[]>`
          select id, blind_choice from checks where question_id = ${questionId} and checker_id = ${current.checker_id} for update`
      : [];
    if (check) {
      if (check.blind_choice !== null) return fail("This checker has already answered it, so the check stays theirs.");
      const [clash] = await tx`select 1 from checks where question_id = ${questionId} and checker_id = ${checkerId}`;
      if (clash) return fail("That person has already checked this question.");
      await tx`update checks set checker_id = ${checkerId}, opened_at = null where id = ${check.id}`;
    } else if (stage === "verifying" && q.q_status === "checking") {
      return fail("This question had no check in that slot when verification started.");
    }
    await tx`insert into question_checkers (question_id, slot, checker_id) values (${questionId}, ${slot}, ${checkerId})
             on conflict (question_id, slot) do update set checker_id = excluded.checker_id`;
    await audit(adminId, "question.set_checker", questionId, { slot, checkerId, from: current?.checker_id ?? null, movedCheck: Boolean(check) }, tx);
    return { ok: true } as Result;
  });
}

/**
 * Locks writing and hands every written C and I question to the two checkers
 * drawn for it, each check with its own shuffled option order. V questions aren't
 * checked: they're accepted on the setter's answer (resolution `unchecked`).
 */
export async function startVerification(adminId: string, sprintId: number): Promise<Result> {
  return sql.begin(async (tx) => {
    const [sprint] = await tx<Sprint[]>`select * from sprints where id = ${sprintId} for update`;
    if (sprint?.status !== "writing") return fail("Only a sprint in its writing stage can start verification.");

    const questions = await tx<{ id: string; code: string; verifiability: Verifiability; question_type: QuestionType; options: Option[]; checkers: string[] }[]>`
      select q.id, q.code, q.verifiability, q.question_type, q.options,
        coalesce((select array_agg(qc.checker_id order by qc.slot) from question_checkers qc where qc.question_id = q.id), '{}') as checkers
      from questions q
      where q.sprint_id = ${sprintId} and q.status = 'written' order by q.assignment_id, q.created_at, q.id`;
    if (questions.length === 0) return fail("No questions have been written yet.");

    const short = questions.filter((q) => q.verifiability !== "V" && q.checkers.length < 2);
    if (short.length) {
      return fail(
        `${short.length} C or I question${short.length === 1 ? " doesn't" : "s don't"} have two checkers yet (${short.slice(0, 3).map((q) => q.code).join(", ")}${short.length > 3 ? ", …" : ""}). Draw checkers for them first.`,
      );
    }

    const rows: { question_id: string; checker_id: string; role: string | null; option_order: string[] }[] = [];
    for (const q of questions) {
      if (q.verifiability === "V") continue;
      const checkers = q.checkers;
      const role = q.verifiability === "C" ? "c" : null;
      for (const checker of checkers) {
        rows.push({ question_id: q.id, checker_id: checker, role, option_order: optionOrder(q.question_type, q.options) });
      }
    }

    if (rows.length) {
      await tx`insert into checks (question_id, checker_id, role, option_order)
               select question_id, checker_id, role, option_order
               from jsonb_to_recordset(${tx.json(rows)}) as r(question_id uuid, checker_id uuid, role text, option_order jsonb)`;
    }
    // V questions the admin reviewed count as accepted by the admin.
    await tx`update questions set status = 'accepted',
               resolution = case when admin_reviewed_at is not null then 'admin_accepted' else 'unchecked' end, updated_at = now()
             where sprint_id = ${sprintId} and status = 'written' and verifiability = 'V'`;
    await tx`update questions set status = 'checking', updated_at = now() where sprint_id = ${sprintId} and status = 'written'`;
    // Writing ends here if the admin didn't stop it earlier.
    await tx`update sprints set status = 'verifying', verification_started_at = now(),
               writing_ended_count = coalesce(writing_ended_count, ${writtenCountSql(sprintId)}),
               writing_ended_at = coalesce(writing_ended_at, now())
             where id = ${sprintId}`;
    await audit(adminId, "sprint.start_verification", sprintId, { questions: questions.length, checks: rows.length }, tx);
    return { ok: true } as Result;
  });
}

/** A sprint paused during verification can be closed without resuming it first. */
export async function closeSprint(adminId: string, sprintId: number): Promise<Result> {
  const sprint = await getSprint(sprintId);
  const stage = sprint?.status === "paused" ? sprint.paused_from : sprint?.status;
  if (stage !== "verifying") return fail("Only a sprint in verification can be closed.");
  await sql`update sprints set status = 'closed', closed_at = now(), paused_from = null, paused_at = null where id = ${sprintId}`;
  await audit(adminId, "sprint.close", sprintId, sprint?.status === "paused" ? { paused: true } : undefined);
  return { ok: true };
}

/** Puts a writing or verifying sprint on hold. It stops being live straight away. */
export async function pauseSprint(adminId: string, sprintId: number): Promise<Result> {
  return sql.begin(async (tx) => {
    const [sprint] = await tx<Sprint[]>`select * from sprints where id = ${sprintId} for update`;
    if (sprint?.status !== "writing" && sprint?.status !== "verifying") {
      return fail("Only a sprint that is being written or verified can be paused.");
    }
    await tx`update sprints set status = 'paused', paused_from = ${sprint.status}, paused_at = now() where id = ${sprintId}`;
    await audit(adminId, "sprint.pause", sprintId, { from: sprint.status }, tx);
    return { ok: true } as Result;
  });
}

/** Puts a paused sprint back in the stage it was paused in. Refused if that's writing and another sprint is being written. */
export async function resumeSprint(adminId: string, sprintId: number): Promise<Result> {
  try {
    return await sql.begin(async (tx) => {
      const [sprint] = await tx<Sprint[]>`select * from sprints where id = ${sprintId} for update`;
      if (sprint?.status !== "paused" || !sprint.paused_from) return fail("Only a paused sprint can be resumed.");
      if (sprint.paused_from === "writing") {
        const [writing] = await tx<{ name: string }[]>`${writingSprintSql()}`;
        if (writing) return fail(writingClash(writing.name));
      }
      await tx`update sprints set status = ${sprint.paused_from}, paused_from = null, paused_at = null where id = ${sprintId}`;
      await audit(adminId, "sprint.resume", sprintId, { to: sprint.paused_from, pausedAt: sprint.paused_at }, tx);
      return { ok: true } as Result;
    });
  } catch (error) {
    // Another sprint started writing at the same moment: the one-writing-sprint index refused this one.
    if ((error as { code?: string }).code === "23505") return fail(writingClash());
    throw error;
  }
}

const writingClash = (name?: string) =>
  `${name ? `“${name}”` : "Another sprint"} is being written right now. Start its verification or pause it before resuming this sprint: only one sprint is written at a time.`;

/**
 * Picks the model-check sample: the sprint's percentage of questions, drawn at
 * random within every subtype (at least one per subtype), so each is covered.
 * Kept in the database, so the same sample is used every time. Description
 * questions are left out: a model's free-text answer can't be scored against
 * the setter's automatically.
 */
export async function drawModelSample(adminId: string, sprintId: number): Promise<Result & { size?: number }> {
  const sprint = await getSprint(sprintId);
  const stage = sprint?.status === "paused" ? sprint.paused_from : sprint?.status;
  if (!sprint || stage === "setup" || stage === "writing") {
    return fail("Draw the sample once writing has finished.");
  }
  const [answered] = await sql`
    select 1 from model_answers ma join model_samples ms on ms.question_id = ma.question_id
    where ms.sprint_id = ${sprintId}`;
  if (answered) return fail("Model answers are already recorded against this sample, so it can't be redrawn.");

  const questions = await sql<{ id: string; subtype_id: number }[]>`
    select id, subtype_id from questions
    where sprint_id = ${sprintId} and status <> 'dropped' and question_type <> 'description'`;
  const bySubtype = new Map<number, string[]>();
  for (const q of questions) bySubtype.set(q.subtype_id, [...(bySubtype.get(q.subtype_id) ?? []), q.id]);
  const picked: string[] = [];
  for (const ids of bySubtype.values()) {
    const take = Math.max(1, Math.ceil((ids.length * sprint.model_sample_pct) / 100));
    picked.push(...shuffled(ids).slice(0, take));
  }

  await sql.begin(async (tx) => {
    await tx`delete from model_samples where sprint_id = ${sprintId}`;
    if (picked.length) {
      await tx`insert into model_samples (sprint_id, question_id)
               select ${sprintId}, unnest(${picked}::uuid[])`;
    }
    await audit(adminId, "sprint.draw_sample", sprintId, { size: picked.length }, tx);
  });
  return { ok: true, size: picked.length };
}
