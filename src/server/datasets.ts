import "server-only";
import type { Fragment } from "postgres";
import { sql } from "./db";

/**
 * The sets of questions the admin works with by name: the whole benchmark, its accepted
 * questions, and every saved question list, such as hard_1124, the final dataset. Defined once,
 * so the image review and the export mean the same thing by them. The export has more to pick
 * from, by how the models did and by status.
 *
 * A list is referred to as "list:<name>".
 */

/** The models' benchmark answers to `q`, counted: how many there are, and how many are right. */
const answered = (condition: Fragment) => sql`(
  q.status = 'accepted' and q.question_type <> 'description' and (
    select c.n > 0 and ${condition} from (
      select count(*) as n, count(*) filter (where a.chosen_option = q.correct_option) as n_right
      from model_answers a where a.question_id = q.id and a.run is not null) c))`;

export type DatasetGroup = "dataset" | "results" | "status";

/** Each set as a condition on `q`, a row of questions. */
const SETS = {
  full: { group: "dataset", label: "Full dataset", about: "Every question the models answered in a benchmark run, whatever its status now.", where: () => sql`exists (select 1 from model_answers a where a.question_id = q.id and a.run is not null)` },
  accepted: { group: "dataset", label: "Accepted questions", about: "Every accepted question, multiple choice and free text.", where: () => sql`q.status = 'accepted'` },
  mcq: { group: "dataset", label: "Accepted multiple choice", about: "Accepted questions with options to pick from.", where: () => sql`q.status = 'accepted' and q.question_type <> 'description'` },
  free_text: { group: "dataset", label: "Accepted free text", about: "Accepted questions answered in words.", where: () => sql`q.status = 'accepted' and q.question_type = 'description'` },
  some_wrong: { group: "results", label: "At least one model wrong", about: "Accepted multiple choice that not every model got right.", where: () => answered(sql`c.n_right < c.n`) },
  half_right: { group: "results", label: "Half the models or fewer right", about: "Accepted multiple choice that at most half the models got right.", where: () => answered(sql`c.n_right * 2 <= c.n`) },
  none_right: { group: "results", label: "No model right", about: "Accepted multiple choice that every model got wrong.", where: () => answered(sql`c.n_right = 0`) },
  not_dropped: { group: "status", label: "Everything except dropped", about: "Every question on the site that hasn't been dropped, checked or not.", where: () => sql`q.status <> 'dropped'` },
  flagged: { group: "status", label: "Flagged", about: "Questions waiting for a decision.", where: () => sql`q.status = 'flagged'` },
  dropped: { group: "status", label: "Dropped", about: "Questions taken out.", where: () => sql`q.status = 'dropped'` },
  all: { group: "status", label: "Every question", about: "Every question on the site, dropped ones too.", where: () => sql`true` },
} as const satisfies Record<string, { group: DatasetGroup; label: string; about: string; where: () => Fragment }>;

const setsIn = (groups: DatasetGroup[]) => Object.entries(SETS).filter(([, s]) => groups.includes(s.group));

export interface DatasetOption {
  key: string;
  group: DatasetGroup;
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

/** The sets with how many questions each has now: the saved lists first, as they hold the final dataset. */
export function datasetsSql(groups: DatasetGroup[] = ["dataset"]): Fragment {
  const plain = setsIn(groups).map(([key, s], i) => sql`
    select ${i + 1}::int as part, null::timestamptz as made, ${key}::text as key, ${s.group}::text as "group", ${s.label}::text as label, ${s.about}::text as about,
      (select count(*)::int from questions q where ${s.where()}) as questions`);
  return sql`
    select key, "group", label, about, questions from (
      select 0 as part, l.created_at as made, 'list:' || l.name as key, 'dataset' as "group",
        case when l.name like 'hard%' then 'Hard set, ' || l.name else l.name end as label, l.description as about,
        (select count(*)::int from question_list_items li where li.list = l.name) as questions
      from question_lists l
      ${plain.reduce((all, part) => sql`${all} union all ${part}`, sql``)}) s
    order by part, made desc`;
}

/** For each image with a question in any dataset, the keys of those datasets: rows of (image_id, keys). */
export function imageDatasetsSql(): Fragment {
  const rows = setsIn(["dataset"]).map(([key, s]) => sql`select q.image_id, ${key}::text as key from questions q where ${s.where()}`);
  return sql`
    select image_id, json_agg(distinct key) as keys from (
      select q.image_id, 'list:' || li.list as key from question_list_items li join questions q on q.id = li.question_id
      ${rows.reduce((all, part) => sql`${all} union all ${part}`, sql``)}) s
    group by image_id`;
}
