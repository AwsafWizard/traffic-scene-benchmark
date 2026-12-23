import "server-only";
import type { Fragment } from "postgres";
import { sql } from "./db";

/**
 * The sets of questions the admin works with by name: the whole benchmark, its accepted
 * questions, and every saved question list, such as hard_1124, the final dataset. Defined once,
 * so the image review and the export mean the same thing by them.
 *
 * A list is referred to as "list:<name>".
 */

/** Each set as a condition on `q`, a row of questions. */
const SETS = {
  full: { label: "Full dataset", about: "Every question the models answered in a benchmark run, whatever its status now.", where: () => sql`exists (select 1 from model_answers a where a.question_id = q.id and a.run is not null)` },
  accepted: { label: "Accepted questions", about: "Every accepted question, multiple choice and free text.", where: () => sql`q.status = 'accepted'` },
  mcq: { label: "Accepted multiple choice", about: "Accepted questions with options to pick from.", where: () => sql`q.status = 'accepted' and q.question_type <> 'description'` },
  free_text: { label: "Accepted free text", about: "Accepted questions answered in words.", where: () => sql`q.status = 'accepted' and q.question_type = 'description'` },
} as const;

export interface DatasetOption {
  key: string;
  label: string;
  about: string;
  questions: number;
}

const LIST = /^list:([a-z0-9_-]{1,60})$/;

/** The condition for a set, on a row of questions called `q`, or null when there's no such set. */
export function datasetWhere(key: string): Fragment | null {
  const list = LIST.exec(key)?.[1];
  if (list) return sql`exists (select 1 from question_list_items li where li.question_id = q.id and li.list = ${list})`;
  return Object.hasOwn(SETS, key) ? SETS[key as keyof typeof SETS].where() : null;
}

/** Every set with how many questions it has now: the saved lists first, as they hold the final dataset. */
export function datasetsSql(): Fragment {
  const plain = Object.entries(SETS).map(([key, s], i) => sql`
    select ${i + 1}::int as part, null::timestamptz as made, ${key}::text as key, ${s.label}::text as label, ${s.about}::text as about,
      (select count(*)::int from questions q where ${s.where()}) as questions`);
  return sql`
    select key, label, about, questions from (
      select 0 as part, l.created_at as made, 'list:' || l.name as key,
        case when l.name like 'hard%' then 'Hard set, ' || l.name else l.name end as label, l.description as about,
        (select count(*)::int from question_list_items li where li.list = l.name) as questions
      from question_lists l
      ${plain.reduce((all, part) => sql`${all} union all ${part}`, sql``)}) s
    order by part, made desc`;
}

/** For each image with a question in any set, the keys of those sets: rows of (image_id, keys). */
export function imageDatasetsSql(): Fragment {
  const rows = Object.entries(SETS).map(([key, s]) => sql`select q.image_id, ${key}::text as key from questions q where ${s.where()}`);
  return sql`
    select image_id, json_agg(distinct key) as keys from (
      select q.image_id, 'list:' || li.list as key from question_list_items li join questions q on q.id = li.question_id
      ${rows.reduce((all, part) => sql`${all} union all ${part}`, sql``)}) s
    group by image_id`;
}
