import "server-only";
import type { Fragment } from "postgres";
import { meSql, type Who } from "./auth";
import { sql } from "./db";
import {
  allowedJudgments,
  CANT_TELL,
  checkComplete,
  decide,
  isOpen,
  needsJudgment,
  NONE,
  TYPED,
  type CheckFacts,
  type CheckRole,
  type Judgment,
  type Outcome,
  type QuestionType,
  type Verifiability,
} from "./engine";
import type { Mark } from "./marks";
import type { Option } from "./questions";
import type { Result } from "./sprints";
import type { StoredImage } from "./storage";

/**
 * The checker's side. Everything here enforces blindness on the server: a
 * checker's page is only ever given what their current step allows, never the
 * setter's answer or another checker's answer early.
 */

const fail = (error: string): Result => ({ ok: false, error });
const MAX_NOTE = 1000;
const notVerifying = (sprintStatus: string) =>
  sprintStatus === "paused" ? "This sprint is paused. You can carry on once the admin resumes it." : "Verification for this sprint has ended.";

interface CheckRow extends CheckFacts {
  id: string;
  question_id: string;
  checker_id: string;
  option_order: string[];
  blind_note: string | null;
  judgment_reason: string | null;
  odd_one: string | null;
  opened_at: Date | null;
  blind_at: Date | null;
}

export interface QueueItem {
  check_id: string;
  /** The question's number, as the setter and admin see it. */
  code: string;
  step: "blind" | "judgment";
  verifiability: Verifiability;
  subtype_code: string;
  subtype_name: string;
  prompt: string;
  image: StoredImage;
}

/** One of a checker's checks in a verifying sprint, as queueSql returns it. */
export type QueueRow = CheckFacts & {
  id: string; code: string; sprint_id: number; verifiability: Verifiability; question_type: QuestionType; correct_option: string;
  subtype_code: string; subtype_name: string; prompt: string; image: StoredImage;
};

/**
 * A JSON array of the checker's checks in every verifying sprint, for use as a
 * column in a page's own statement. `me` must be a CTE in that statement.
 */
export function queueSql(): Fragment {
  return sql`coalesce((
    select json_agg(json_build_object(
        'id', c.id, 'code', q.code, 'sprint_id', q.sprint_id, 'role', c.role, 'blind_choice', c.blind_choice, 'judgment', c.judgment,
        'verifiability', q.verifiability, 'question_type', q.question_type, 'correct_option', q.correct_option,
        'prompt', q.prompt, 'subtype_code', st.code, 'subtype_name', st.name,
        'image', json_build_object('id', i.id, 'storage', i.storage, 'storage_key', i.storage_key, 'version', i.version))
      order by c.created_at, st.sort, q.created_at)
    from checks c join questions q on q.id = c.question_id join sprints s on s.id = q.sprint_id
    join subtypes st on st.id = q.subtype_id join images i on i.id = q.image_id
    where c.checker_id = (select id from me) and s.status = 'verifying'), '[]')`;
}

/** What's left to do and how much is done, blind steps after second steps. */
export function queueFrom(rows: QueueRow[]): { todo: QueueItem[]; done: number } {
  const todo: QueueItem[] = [];
  let done = 0;
  for (const r of rows) {
    if (checkComplete(r, r)) {
      done++;
      continue;
    }
    todo.push({
      check_id: r.id,
      code: r.code,
      step: r.blind_choice === null ? "blind" : "judgment",
      verifiability: r.verifiability,
      subtype_code: r.subtype_code,
      subtype_name: r.subtype_name,
      prompt: r.prompt,
      image: r.image,
    });
  }
  // Finish second steps before starting new questions.
  todo.sort((a, b) => (a.step === b.step ? 0 : a.step === "judgment" ? -1 : 1));
  return { todo, done };
}

/**
 * The rows in the same sprint as one check, so a checker with work in two sprints
 * finishes the one they're in. All of them if that check isn't in the queue.
 */
export function sameSprint(rows: QueueRow[], checkId: string): QueueRow[] {
  const sprintId = rows.find((r) => r.id === checkId)?.sprint_id;
  return sprintId === undefined ? rows : rows.filter((r) => r.sprint_id === sprintId);
}

const queueRows = async (who: Who): Promise<QueueRow[]> =>
  (await sql<{ queue: QueueRow[] }[]>`with me as (${meSql(who)}) select ${queueSql()} as queue`)[0].queue;

/** Everything this person still has to do in the verifying sprints, second steps first. */
export async function myQueue(who: Who): Promise<{ todo: QueueItem[]; done: number }> {
  return queueFrom(await queueRows(who));
}

export interface ChoiceView {
  choice: string;
  note: string | null;
}

export type TaskView = {
  check_id: string;
  /** The question's number, as the setter and admin see it. */
  code: string;
  role: CheckRole | null;
  verifiability: Verifiability;
  question_type: QuestionType;
  subtype: string;
  prompt: string;
  /**
   * Options in the order this checker sees them. Empty on a description
   * question's blind step, where the one "option" is the setter's answer.
   */
  options: Option[];
  image: StoredImage;
  /** The setter's marks, drawn over the image: part of the question, so shown from the blind step on. */
  marks: Mark[];
} & (
  | { step: "blind" }
  | {
      step: "judgment";
      mine: ChoiceView;
      setter: string;
      /** Only for the third checker on an I question. */
      second?: ChoiceView;
    }
  | { step: "done"; summary: string }
);

type TaskRow = CheckRow & {
  code: string;
  verifiability: Verifiability; question_type: QuestionType; correct_option: string; prompt: string; options: Option[];
  subtype_code: string; subtype_name: string; sprint_status: string; marks: Mark[];
};
type SecondAnswer = { blind_choice: string | null; blind_note: string | null };

type TaskRowWithImage = TaskRow & {
  image_id: string; storage: StoredImage["storage"]; storage_key: string; version: string | null;
  second_choice: string | null; second_note: string | null;
};

/**
 * One check as a JSON object (null if it isn't this checker's), for a column in a
 * page's own statement; `me` must be a CTE there. Includes the second checker's
 * answer, which the third is shown.
 */
export function taskSql(checkId: string): Fragment {
  return sql`(select row_to_json(t) from (
    select c.*, q.code, q.verifiability, q.question_type, q.correct_option, q.prompt, q.options, q.marks, st.code as subtype_code,
      st.name as subtype_name, i.id as image_id, i.storage, i.storage_key, i.version, s.status as sprint_status,
      sc.blind_choice as second_choice, sc.blind_note as second_note
    from checks c join questions q on q.id = c.question_id join subtypes st on st.id = q.subtype_id
    join images i on i.id = q.image_id join sprints s on s.id = q.sprint_id
    left join checks sc on c.role = 'third' and sc.question_id = c.question_id and sc.role = 'second'
    where c.id = ${checkId} and c.checker_id = (select id from me)) t)`;
}

/** A data-modifying CTE marking the check opened on its first visit during verification. */
export function markOpenedSql(checkId: string): Fragment {
  return sql`update checks set opened_at = now()
    where id = ${checkId} and checker_id = (select id from me) and opened_at is null and exists (
      select 1 from questions q join sprints s on s.id = q.sprint_id
      where q.id = checks.question_id and s.status = 'verifying')
    returning id`;
}

export function taskFrom(row: TaskRowWithImage | null): TaskView | null {
  if (!row) return null;
  const image = { id: row.image_id, storage: row.storage, storage_key: row.storage_key, version: row.version };
  return { ...viewOf(row, { blind_choice: row.second_choice, blind_note: row.second_note }), image } as TaskView;
}

export async function getTask(userId: string, checkId: string): Promise<TaskView | null> {
  const [{ task }] = await sql<{ task: TaskRowWithImage | null }[]>`
    with me as (${meSql(userId)}), opened as (${markOpenedSql(checkId)})
    select ${taskSql(checkId)} as task`;
  return taskFrom(task);
}

/** What the checker sees, from their check and its question. `second` is the second checker's answer, shown to the third. */
function viewOf(row: TaskRow, second: SecondAnswer | undefined): CheckView {
  const byId = new Map(row.options.map((o) => [o.id, o]));
  const blindStep = row.blind_choice === null;
  const base = {
    check_id: row.id,
    code: row.code,
    role: row.role,
    verifiability: row.verifiability,
    question_type: row.question_type,
    subtype: `${row.subtype_code} ${row.subtype_name}`,
    prompt: row.prompt,
    // A description question's only option is the setter's answer: never sent before the blind answer is in.
    options: isOpen(row) && blindStep ? [] : row.option_order.map((id) => byId.get(id)!).filter(Boolean),
    marks: row.marks,
  };

  if (row.blind_choice === null) {
    return row.sprint_status === "verifying" ? { ...base, step: "blind" } : { ...base, step: "done", summary: notVerifying(row.sprint_status) };
  }
  const mine = { choice: row.blind_choice, note: row.blind_note };

  if (needsJudgment(row, row) && row.judgment === null && row.sprint_status === "verifying") {
    if (row.role === "third" && second?.blind_choice) {
      return { ...base, step: "judgment", mine, setter: row.correct_option, second: { choice: second.blind_choice, note: second.blind_note } };
    }
    return { ...base, step: "judgment", mine, setter: row.correct_option };
  }
  if (needsJudgment(row, row) && row.judgment === null && row.sprint_status === "paused") {
    return { ...base, step: "done", summary: notVerifying(row.sprint_status) };
  }

  return { ...base, step: "done", summary: doneSummary(row) };
}

/** A task as the checker's browser gets it: everything but the image record, which the page turns into a URL. */
export type CheckView = TaskView extends infer T ? (T extends unknown ? Omit<T, "image"> : never) : never;

export function withoutImage(task: TaskView): CheckView {
  const view: Partial<TaskView> = { ...task };
  delete view.image;
  return view as CheckView;
}

function doneSummary(row: CheckRow & { verifiability: Verifiability; question_type: QuestionType; correct_option: string }): string {
  switch (row.verifiability) {
    case "V":
      if (isOpen(row) ? row.judgment === "same" : row.blind_choice === row.correct_option) return "Your answer matched the setter's.";
      return row.judgment === "misread"
        ? "You said you misread it, so the setter's answer stands."
        : "You reported a mistake by the setter. The admin will review it.";
    case "C":
      // C stays blind even afterwards: the other checker may not have answered yet.
      return "Your answer is recorded. Thanks.";
    case "I":
      return row.judgment === "agree" || row.judgment === "all_agree"
        ? "You agreed. Your answer is recorded."
        : "You disagreed. Your reason is recorded for the admin.";
  }
}

/** A check with its question and the question's other checks, as one save step needs them. */
type Facts = TaskRow & {
  /** The signed-in annotator, read in the same statement; null if the session has ended. */
  me_id: string | null;
  status: string;
  checks_version: number;
  others: (CheckFacts & { id: string; blind_note: string | null; blind_at: string | null })[];
};

async function readFacts(who: Who, checkId: string): Promise<Facts | null> {
  const [row] = await sql<Facts[]>`
    with me as (${meSql(who)})
    select (select id from me where role = 'annotator') as me_id, c.*, q.code, q.verifiability, q.question_type, q.correct_option, q.prompt, q.options, q.marks, q.status, q.checks_version,
      st.code as subtype_code, st.name as subtype_name, s.status as sprint_status,
      coalesce((select json_agg(json_build_object('id', o.id, 'role', o.role, 'blind_choice', o.blind_choice,
                  'blind_note', o.blind_note, 'judgment', o.judgment, 'blind_at', o.blind_at))
                from checks o where o.question_id = c.question_id and o.id <> c.id), '[]') as others
    from checks c join questions q on q.id = c.question_id join subtypes st on st.id = q.subtype_id
    join sprints s on s.id = q.sprint_id
    where c.id = ${checkId}`;
  return row ?? null;
}

/**
 * Writes one step and the question's new state in a single statement, but only if
 * nothing about the question changed since `row` was read: same checks_version
 * (bumped by a trigger whenever any of its checks changes), same status, sprint
 * still verifying. The question row is locked while it checks, so two checkers
 * saving at the same moment go one after the other. False if it didn't land.
 */
async function writeStep(row: Facts, userId: string, set: Fragment, guard: Fragment, outcome: Outcome): Promise<boolean> {
  const status = outcome.state === "pending" ? null : outcome.state;
  const resolution = outcome.state === "accepted" ? outcome.resolution : outcome.state === "flagged" ? outcome.reason : null;
  const [result] = await sql<{ saved: number }[]>`
    with lock as (
      select q.id from questions q join sprints s on s.id = q.sprint_id
      where q.id = ${row.question_id} and q.checks_version = ${row.checks_version} and q.status = ${row.status}
        and s.status = 'verifying'
      for update of q
    ),
    saved as (
      update checks set ${set}
      where id = ${row.id} and checker_id = ${userId} and ${guard} and exists (select 1 from lock)
      returning id
    ),
    settled as (
      update questions set status = ${status}, resolution = ${resolution}, updated_at = now()
      where id = ${row.question_id} and ${status}::text is not null and exists (select 1 from saved)
      returning id
    )
    select (select count(*) from saved)::int as saved`;
  return result.saved > 0;
}

type Planned = { ok: true; set: Fragment; guard: Fragment; mine: Partial<CheckRow> };

/**
 * One check step in two round trips: one read (the session check included), then
 * one guarded write. If someone else changed the question in between, read
 * again and retry: as safe as the old locked transaction, without holding a lock
 * across round trips. Answers with the task as it now stands.
 */
async function saveStep(
  who: Who,
  checkId: string,
  plan: (row: Facts) => Result | Planned,
): Promise<Result & { task?: CheckView }> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await readFacts(who, checkId);
    if (!row) return fail("Task not found.");
    if (!row.me_id) return fail("Your session has ended. Sign in again.");
    if (row.checker_id !== row.me_id) return fail("Task not found.");
    const me = { id: row.me_id };
    if (row.sprint_status !== "verifying") return fail(notVerifying(row.sprint_status));
    const planned = plan(row);
    if (!("set" in planned)) return planned;
    const next: Facts = { ...row, ...planned.mine };
    const outcome: Outcome = row.status === "checking" ? decide(row, [...row.others, next]) : { state: "pending" };
    try {
      if (await writeStep(row, me.id, planned.set, planned.guard, outcome)) {
        return { ok: true, task: viewOf(next, row.others.find((o) => o.role === "second")) };
      }
    } catch (error) {
      // Two writers locking the same rows in opposite order: Postgres cancels one. Just retry.
      if ((error as { code?: string }).code !== "40P01") throw error;
    }
  }
  return fail("Someone else was saving this question at the same moment. Try again.");
}

export function submitBlind(
  who: Who,
  checkId: string,
  choice: string,
  noteInput: string,
): Promise<Result & { task?: CheckView }> {
  const note = noteInput.trim();
  return saveStep(who, checkId, (row) => {
    if (row.blind_choice !== null) return fail("You've already answered this one.");

    const open = isOpen(row);
    // On a description question the checker types their answer; it's kept as the note.
    const special = choice === CANT_TELL || (open ? choice === TYPED : choice === NONE);
    const picked = !open && row.options.some((o) => o.id === choice);
    if (!special && !picked) return fail(open ? "Write your answer." : "Pick one of the options.");
    if (choice === TYPED && !note) return fail("Write your answer.");
    if (choice === NONE && !note) return fail("Type what the correct answer is.");
    if (choice === CANT_TELL && !note) return fail("Say why it can't be told from the image.");
    if (note.length > MAX_NOTE) return fail("Keep it under 1,000 characters.");

    // On I questions whoever answers first plays "second".
    const role = row.verifiability === "I" ? (row.others.some((o) => o.blind_at !== null) ? "third" : "second") : row.role;
    const blindNote = special ? note : null;
    return {
      ok: true,
      set: sql`blind_choice = ${choice}, blind_note = ${blindNote}, blind_at = now(), role = ${role},
               opened_at = coalesce(opened_at, now())`,
      guard: sql`blind_choice is null`,
      mine: { blind_choice: choice, blind_note: blindNote, role, blind_at: new Date() },
    };
  });
}

export function submitJudgment(
  who: Who,
  checkId: string,
  judgment: string,
  reasonInput: string,
  oddOne: string | null,
): Promise<Result & { task?: CheckView }> {
  const reason = reasonInput.trim();
  return saveStep(who, checkId, (row) => {
    if (row.blind_choice === null) return fail("Answer the question first.");
    if (row.judgment !== null) return fail("You've already finished this one.");
    if (!needsJudgment(row, row) || !row.role) return fail("Nothing more is needed here.");
    if (!allowedJudgments(row.role, isOpen(row)).includes(judgment as Judgment)) return fail("Pick one of the choices.");
    if (judgment === "same" && row.blind_choice !== TYPED) return fail("Pick one of the choices.");

    const needsReason = ["setter_mistake", "disagree", "not_all_agree"].includes(judgment);
    if (needsReason && !reason) return fail("Give a short reason.");
    if (reason.length > MAX_NOTE) return fail("Keep it under 1,000 characters.");
    if (judgment === "not_all_agree" && !["setter", "second", "mine"].includes(oddOne ?? "")) {
      return fail("Say which answer is the odd one out.");
    }
    const odd = judgment === "not_all_agree" ? oddOne : null;
    return {
      ok: true,
      set: sql`judgment = ${judgment}, judgment_reason = ${reason || null}, odd_one = ${odd}, judged_at = now()`,
      guard: sql`judgment is null and blind_choice is not null`,
      mine: { judgment: judgment as Judgment, judgment_reason: reason || null, odd_one: odd },
    };
  });
}

/** The next unfinished task in the same sprint as this one, if any. */
export async function nextTaskId(who: Who, checkId: string): Promise<string | null> {
  const { todo } = queueFrom(sameSprint(await queueRows(who), checkId));
  return todo[0]?.check_id ?? null;
}
