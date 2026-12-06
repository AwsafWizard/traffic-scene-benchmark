import "server-only";
import { cache } from "react";
import { audit } from "./audit";
import { sql } from "./db";
import { drawCheckers, type DrawTopic } from "./draw";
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
 * Only one sprint can be writing or verifying at a time: that one is "live".
 *
 * A writing or verifying sprint can be paused (status `paused`, with the stage
 * kept in `paused_from`). A paused sprint isn't live, so annotators can't see,
 * write or check in it, and the admin can start another sprint meanwhile.
 * Resuming puts it back in its stage, once no other sprint is live.
 */

export type SprintStatus = "setup" | "writing" | "paused" | "verifying" | "closed";
export type PausableStage = "writing" | "verifying";

export interface Sprint {
  id: number;
  name: string;
  status: SprintStatus;
  model_sample_pct: number;
  created_at: Date;
  writing_started_at: Date | null;
  verification_started_at: Date | null;
  closed_at: Date | null;
  /** When writing should be done by. Verification starting ends writing. */
  writing_deadline: Date | null;
  /** When checking should be done by. Closing the sprint ends checking. */
  checking_deadline: Date | null;
  /** The stage a paused sprint goes back to when resumed; null unless paused. */
  paused_from: PausableStage | null;
  paused_at: Date | null;
}

export interface Assignment {
  id: number;
  sprint_id: number;
  annotator_id: string;
  annotator_name: string;
  category_id: number;
  category_code: string;
  category_name: string;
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
  checkers: { slot: number; id: string; name: string }[];
}

export type Result = { ok: true } | { ok: false; error: string };
const fail = (error: string): Result => ({ ok: false, error });

export async function liveSprint(): Promise<Sprint | null> {
  const [row] = await sql<Sprint[]>`select * from sprints where status in ('writing', 'verifying')`;
  return row ?? null;
}

export async function listSprints(): Promise<(Sprint & { questions: number; assignments: number })[]> {
  return sql`
    select s.*,
      (select count(*)::int from questions q where q.sprint_id = s.id and q.status <> 'dropped') as questions,
      (select count(*)::int from assignments a where a.sprint_id = s.id) as assignments
    from sprints s order by s.id desc`;
}

export async function getSprint(id: number): Promise<Sprint | null> {
  const [row] = await sql<Sprint[]>`select * from sprints where id = ${id}`;
  return row ?? null;
}

export async function sprintAssignments(sprintId: number, annotatorId?: string): Promise<Assignment[]> {
  const rows = await sql<Omit<Assignment, "checkers">[]>`
    select a.id, a.sprint_id, a.annotator_id, u.display_name as annotator_name,
      a.category_id, c.code as category_code, c.name as category_name,
      a.subtype_id, st.code as subtype_code, st.name as subtype_name, a.target,
      count(q.id) filter (where q.status <> 'dropped')::int as written,
      count(q.id) filter (where q.status = 'accepted')::int as accepted,
      count(q.id) filter (where q.status = 'flagged')::int as flagged,
      count(q.id) filter (where q.status = 'checking')::int as checking,
      count(q.id) filter (where q.status <> 'dropped' and not (q.subtype_id = a.subtype_id
        or (a.subtype_id is null and qs.category_id = a.category_id)))::int as off_topic
    from assignments a
    join users u on u.id = a.annotator_id
    join categories c on c.id = a.category_id
    left join subtypes st on st.id = a.subtype_id
    left join questions q on q.assignment_id = a.id
    left join subtypes qs on qs.id = q.subtype_id
    where a.sprint_id = ${sprintId} and ${annotatorId ? sql`a.annotator_id = ${annotatorId}` : sql`true`}
    group by a.id, u.display_name, c.code, c.name, c.sort, st.code, st.name, st.sort
    order by c.sort, c.code, st.sort nulls first, u.display_name`;
  const slots = await sql<{ assignment_id: number; slot: number; id: string; name: string }[]>`
    select cs.assignment_id, cs.slot, u.id, u.display_name as name
    from checker_slots cs join users u on u.id = cs.checker_id
    join assignments a on a.id = cs.assignment_id
    where a.sprint_id = ${sprintId} order by cs.slot`;
  return rows.map((r) => ({
    ...r,
    checkers: slots.filter((s) => s.assignment_id === r.id).map(({ slot, id, name }) => ({ slot, id, name })),
  }));
}

export async function createSprint(adminId: string, name: string, samplePct: number): Promise<Result & { id?: number }> {
  if (!name.trim()) return fail("Give the sprint a name.");
  if (!(samplePct >= 1 && samplePct <= 100)) return fail("The model-check sample is 1–100%.");
  const [row] = await sql<{ id: number }[]>`
    insert into sprints (name, model_sample_pct) values (${name.trim()}, ${Math.round(samplePct)}) returning id`;
  await audit(adminId, "sprint.create", row.id, { name });
  return { ok: true, id: row.id };
}

export async function updateSprint(adminId: string, id: number, name: string, samplePct: number): Promise<Result> {
  if (!name.trim()) return fail("Give the sprint a name.");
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
  input: { annotatorId: string; categoryId: number; subtypeId: number | null; target: number },
): Promise<Result> {
  const sprint = await getSprint(sprintId);
  if (!sprint || !["setup", "writing"].includes(sprint.status)) {
    return fail("Topics can only be assigned while the sprint is being set up or written.");
  }
  if (!Number.isInteger(input.target) || input.target < 1 || input.target > 10000) return fail("Target is a whole number from 1.");
  const [annotator] = await sql`select 1 from users where id = ${input.annotatorId} and role = 'annotator' and active`;
  if (!annotator) return fail("Pick an active annotator.");
  if (await isGrounder(sprintId, input.annotatorId)) {
    return fail("That person is a grounder in this sprint: they only check, so they can't be given a topic here.");
  }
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
  await sql`update assignments set target = ${target} where id = ${assignmentId}`;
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
  if (await liveSprint()) return fail("Another sprint is still live. Close or pause it first.");
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from assignments where sprint_id = ${sprintId}`;
  if (n === 0) return fail("Assign at least one topic first.");
  await sql`update sprints set status = 'writing', writing_started_at = now() where id = ${sprintId}`;
  await audit(adminId, "sprint.start_writing", sprintId);
  return { ok: true };
}

// Grounders ----------------------------------------------------------------------

/**
 * A grounder only checks in the sprint they were added to: they can't be given a
 * topic there, and don't see the Write page while it's live. The same person can
 * write in another sprint. Like every active annotator, they can be drawn or
 * swapped in as a checker.
 */
export interface SprintGrounder {
  id: string;
  display_name: string;
  /** Topics they're a checker on in this sprint. */
  slots: number;
}

export async function sprintGrounders(sprintId: number): Promise<SprintGrounder[]> {
  return sql<SprintGrounder[]>`
    select u.id, u.display_name,
      (select count(*)::int from checker_slots cs join assignments a on a.id = cs.assignment_id
        where a.sprint_id = ${sprintId} and cs.checker_id = u.id) as slots
    from sprint_grounders g join users u on u.id = g.user_id
    where g.sprint_id = ${sprintId} order by u.display_name`;
}

export async function isGrounder(sprintId: number, userId: string): Promise<boolean> {
  const [row] = await sql`select 1 from sprint_grounders where sprint_id = ${sprintId} and user_id = ${userId}`;
  return Boolean(row);
}

/** Whether this person is only checking in the live sprint, so has nothing to write. */
// Memoised per request: the layout's nav and the page both ask.
export const groundingInLiveSprint = cache(async (userId: string): Promise<boolean> => {
  const [row] = await sql`
    select 1 from sprint_grounders g join sprints s on s.id = g.sprint_id
    where g.user_id = ${userId} and s.status in ('writing', 'verifying')`;
  return Boolean(row);
});

export async function addSprintGrounder(adminId: string, sprintId: number, userId: string): Promise<Result> {
  const sprint = await getSprint(sprintId);
  if (!sprint || sprint.status === "closed") return fail("Grounders can only be added before the sprint closes.");
  const [person] = await sql`select 1 from users where id = ${userId} and role = 'annotator' and active`;
  if (!person) return fail("Pick an active annotator.");
  const [topic] = await sql`select 1 from assignments where sprint_id = ${sprintId} and annotator_id = ${userId}`;
  if (topic) return fail("That person has a topic in this sprint. Remove it first to make them a grounder here.");
  await sql`insert into sprint_grounders (sprint_id, user_id) values (${sprintId}, ${userId}) on conflict do nothing`;
  await audit(adminId, "sprint.add_grounder", sprintId, { userId });
  return { ok: true };
}

export async function removeSprintGrounder(adminId: string, sprintId: number, userId: string): Promise<Result> {
  const [slot] = await sql`
    select 1 from checker_slots cs join assignments a on a.id = cs.assignment_id
    where a.sprint_id = ${sprintId} and cs.checker_id = ${userId}`;
  if (slot) return fail("They're a checker on a topic in this sprint. Swap them out first.");
  const [check] = await sql`
    select 1 from checks c join questions q on q.id = c.question_id
    where q.sprint_id = ${sprintId} and c.checker_id = ${userId}`;
  if (check) return fail("They've already been given checks in this sprint, so they stay.");
  await sql`delete from sprint_grounders where sprint_id = ${sprintId} and user_id = ${userId}`;
  await audit(adminId, "sprint.remove_grounder", sprintId, { userId });
  return { ok: true };
}

interface TopicFacts {
  assignment_id: number;
  annotator_id: string;
  category_id: number;
  subtype_id: number | null;
  /** Written C and I questions; V questions aren't checked. */
  ci: number;
}

async function sprintTopics(sprintId: number): Promise<{ facts: TopicFacts[]; topics: DrawTopic[] }> {
  const facts = await sql<TopicFacts[]>`
    select a.id as assignment_id, a.annotator_id, a.category_id, a.subtype_id,
      count(q.id) filter (where q.status = 'written' and q.verifiability <> 'V')::int as ci
    from assignments a left join questions q on q.assignment_id = a.id
    where a.sprint_id = ${sprintId} group by a.id`;
  // Whole-type topics need their category's subtypes: fetched once, not per topic.
  const categories = [...new Set(facts.filter((f) => !f.subtype_id).map((f) => f.category_id))];
  const subtypes = categories.length
    ? await sql<{ id: number; category_id: number }[]>`select id, category_id from subtypes where category_id in ${sql(categories)}`
    : [];
  const topics: DrawTopic[] = facts.map((f) => ({
    assignmentId: f.assignment_id,
    authorId: f.annotator_id,
    subtypeIds: f.subtype_id ? [f.subtype_id] : subtypes.filter((s) => s.category_id === f.category_id).map((s) => s.id),
    // V questions aren't checked, so only C and I questions count.
    loadPerChecker: f.ci,
  }));
  return { facts, topics };
}

/** Draws two checkers for every topic that has C or I questions, replacing any earlier draw. */
export async function drawSprintCheckers(adminId: string, sprintId: number): Promise<Result> {
  const sprint = await getSprint(sprintId);
  if (sprint?.status !== "writing") return fail("Checkers are drawn while the sprint is in its writing stage.");
  const { facts, topics } = await sprintTopics(sprintId);
  const annotators = (await sql<{ id: string }[]>`select id from users where role = 'annotator' and active`).map((r) => r.id);
  const result = drawCheckers(topics, annotators);
  if (!result.ok) {
    const f = facts.find((t) => t.assignment_id === result.assignmentId);
    const [who] = await sql<{ display_name: string }[]>`select display_name from users where id = ${f?.annotator_id ?? null}`;
    return fail(`${who?.display_name ?? "A"}'s topic: ${result.error}`);
  }
  const withQuestions = new Set(facts.filter((f) => f.ci > 0).map((f) => f.assignment_id));
  const rows = result.slots
    .filter((s) => withQuestions.has(s.assignmentId))
    .flatMap((s) => s.checkerIds.map((checker_id, i) => ({ assignment_id: s.assignmentId, slot: i + 1, checker_id })));

  await sql.begin(async (tx) => {
    await tx`delete from checker_slots where assignment_id in (select id from assignments where sprint_id = ${sprintId})`;
    if (rows.length) {
      await tx`insert into checker_slots (assignment_id, slot, checker_id)
               select assignment_id, slot, checker_id
               from jsonb_to_recordset(${tx.json(rows)}) as r(assignment_id int, slot int, checker_id uuid)`;
    }
    await audit(adminId, "sprint.draw_checkers", sprintId, { topics: rows.length / 2 }, tx);
  });
  return { ok: true };
}

/**
 * The admin swapping a topic's checker by hand. The same eligibility rule applies.
 *
 * During verification the swap also hands over work: every check the old checker
 * hasn't answered yet on this topic's questions moves to the new one. Checks
 * they've already answered stay theirs.
 */
export async function setCheckerSlot(adminId: string, assignmentId: number, slot: number, checkerId: string): Promise<Result> {
  const [a] = await sql<{ sprint_id: number; status: SprintStatus }[]>`
    select a.sprint_id, s.status from assignments a join sprints s on s.id = a.sprint_id where a.id = ${assignmentId}`;
  if (!a || (a.status !== "writing" && a.status !== "verifying")) {
    return fail("Checkers can only be changed while the sprint is being written or verified.");
  }
  if (slot !== 1 && slot !== 2) return fail("Bad slot.");
  const [person] = await sql`select 1 from users where id = ${checkerId} and role = 'annotator' and active`;
  if (!person) return fail("Pick an active annotator.");
  const { facts, topics } = await sprintTopics(a.sprint_id);
  const topic = topics.find((t) => t.assignmentId === assignmentId)!;
  const conflicts = facts.filter(
    (f) => f.annotator_id === checkerId && topics.find((t) => t.assignmentId === f.assignment_id)!.subtypeIds.some((s) => topic.subtypeIds.includes(s)),
  );
  if (conflicts.length) return fail("That person writes in this topic (or one that overlaps it), so they can't check it.");
  const [other] = await sql`select 1 from checker_slots where assignment_id = ${assignmentId} and slot <> ${slot} and checker_id = ${checkerId}`;
  if (other) return fail("That person is already this topic's other checker.");

  if (a.status === "writing") {
    await sql`insert into checker_slots (assignment_id, slot, checker_id) values (${assignmentId}, ${slot}, ${checkerId})
              on conflict (assignment_id, slot) do update set checker_id = excluded.checker_id`;
    await audit(adminId, "assignment.set_checker", assignmentId, { slot, checkerId });
    return { ok: true };
  }

  return sql.begin(async (tx) => {
    const [current] = await tx<{ checker_id: string }[]>`
      select checker_id from checker_slots where assignment_id = ${assignmentId} and slot = ${slot} for update`;
    if (!current) return fail("This topic had no checkers when verification started.");
    if (current.checker_id === checkerId) return { ok: true } as Result;
    const open = await tx<{ id: string; question_id: string }[]>`
      select c.id, c.question_id from checks c join questions q on q.id = c.question_id
      where q.assignment_id = ${assignmentId} and c.checker_id = ${current.checker_id} and c.blind_choice is null
      for update of c`;
    // Someone can check a question only once: an earlier swap may have left the
    // new person with an answered check on one of these questions.
    const [clash] = await tx`
      select 1 from checks where checker_id = ${checkerId}
        and question_id = any(${open.map((c) => c.question_id)}::uuid[])`;
    if (clash) return fail("That person has already checked some of this topic's questions, so they can't take over these.");

    await tx`update checker_slots set checker_id = ${checkerId} where assignment_id = ${assignmentId} and slot = ${slot}`;
    await tx`update checks set checker_id = ${checkerId}, opened_at = null where id = any(${open.map((c) => c.id)}::uuid[])`;
    await audit(adminId, "assignment.set_checker", assignmentId, { slot, checkerId, from: current.checker_id, moved: open.length }, tx);
    return { ok: true } as Result;
  });
}

/**
 * Locks writing and hands every written C and I question to its topic's two
 * checkers, each check with its own shuffled option order. V questions aren't
 * checked: they're accepted on the setter's answer (resolution `unchecked`).
 */
export async function startVerification(adminId: string, sprintId: number): Promise<Result> {
  return sql.begin(async (tx) => {
    const [sprint] = await tx<Sprint[]>`select * from sprints where id = ${sprintId} for update`;
    if (sprint?.status !== "writing") return fail("Only a sprint in its writing stage can start verification.");

    const questions = await tx<{ id: string; assignment_id: number; verifiability: Verifiability; question_type: QuestionType; options: Option[] }[]>`
      select id, assignment_id, verifiability, question_type, options from questions
      where sprint_id = ${sprintId} and status = 'written' order by assignment_id, created_at, id`;
    if (questions.length === 0) return fail("No questions have been written yet.");

    const slots = await tx<{ assignment_id: number; slot: number; checker_id: string }[]>`
      select cs.assignment_id, cs.slot, cs.checker_id from checker_slots cs
      join assignments a on a.id = cs.assignment_id where a.sprint_id = ${sprintId}`;
    const byTopic = new Map<number, string[]>();
    for (const s of slots.sort((x, y) => x.slot - y.slot)) {
      byTopic.set(s.assignment_id, [...(byTopic.get(s.assignment_id) ?? []), s.checker_id]);
    }

    const rows: { question_id: string; checker_id: string; role: string | null; option_order: string[] }[] = [];
    for (const q of questions) {
      if (q.verifiability === "V") continue;
      const checkers = byTopic.get(q.assignment_id);
      if (!checkers || checkers.length < 2) return fail("Every topic with C or I questions needs two checkers. Draw them first.");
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
    await tx`update questions set status = 'accepted', resolution = 'unchecked', updated_at = now()
             where sprint_id = ${sprintId} and status = 'written' and verifiability = 'V'`;
    await tx`update questions set status = 'checking', updated_at = now() where sprint_id = ${sprintId} and status = 'written'`;
    await tx`update sprints set status = 'verifying', verification_started_at = now() where id = ${sprintId}`;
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

/** Puts a paused sprint back in the stage it was paused in. Refused while another sprint is live. */
export async function resumeSprint(adminId: string, sprintId: number): Promise<Result> {
  try {
    return await sql.begin(async (tx) => {
      const [sprint] = await tx<Sprint[]>`select * from sprints where id = ${sprintId} for update`;
      if (sprint?.status !== "paused" || !sprint.paused_from) return fail("Only a paused sprint can be resumed.");
      const [live] = await tx<{ name: string }[]>`select name from sprints where status in ('writing', 'verifying')`;
      if (live) return fail(liveClash(live.name));
      await tx`update sprints set status = ${sprint.paused_from}, paused_from = null, paused_at = null where id = ${sprintId}`;
      await audit(adminId, "sprint.resume", sprintId, { to: sprint.paused_from, pausedAt: sprint.paused_at }, tx);
      return { ok: true } as Result;
    });
  } catch (error) {
    // Another sprint went live at the same moment: the one-live-sprint index refused this one.
    if ((error as { code?: string }).code === "23505") return fail(liveClash());
    throw error;
  }
}

const liveClash = (name?: string) =>
  `${name ? `“${name}”` : "Another sprint"} is live right now. Pause or close it before resuming this sprint, so only one sprint is live at a time.`;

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
