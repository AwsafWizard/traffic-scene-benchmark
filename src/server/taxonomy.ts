import "server-only";
import type { Fragment } from "postgres";
import { sql, type Tx } from "./db";
import { QUESTION_TYPES, type QuestionType, type Verifiability } from "./engine";

export interface Subtype {
  id: number;
  category_id: number;
  code: string;
  name: string;
  keywords: string | null;
  verifiability: Verifiability;
  /** Every question written in this subtype has this type. */
  question_type: QuestionType;
  regional: boolean;
  sort: number;
  active: boolean;
  system: boolean;
}

export interface Category {
  id: number;
  code: string;
  name: string;
  description: string | null;
  sort: number;
  active: boolean;
  system: boolean;
  subtypes: Subtype[];
}

export interface Tag {
  id: number;
  group_id: number;
  name: string;
  sort: number;
  active: boolean;
}

export interface TagGroup {
  id: number;
  name: string;
  required: boolean;
  sort: number;
  active: boolean;
  tags: Tag[];
}

/** Categories with their subtypes, in display order. */
export async function getTaxonomy({ activeOnly = false } = {}): Promise<Category[]> {
  return sql<Category[]>`${taxonomySql({ activeOnly })}`;
}

/** Categories with their subtypes nested, in one query. */
export const taxonomySql = ({ activeOnly = false } = {}): Fragment => sql`
    select c.id, c.code, c.name, c.description, c.sort, c.active, c.system,
      coalesce((
        select json_agg(json_build_object('id', s.id, 'category_id', s.category_id, 'code', s.code, 'name', s.name,
                 'keywords', s.keywords, 'verifiability', s.verifiability, 'question_type', s.question_type,
                 'regional', s.regional, 'sort', s.sort, 'active', s.active, 'system', s.system) order by s.sort, s.code)
        from subtypes s where s.category_id = c.id and ${activeOnly ? sql`s.active` : sql`true`}), '[]') as subtypes
    from categories c
    where ${activeOnly ? sql`c.active` : sql`true`}
    order by c.sort, c.code`;

export async function getTagGroups({ activeOnly = false } = {}): Promise<TagGroup[]> {
  return sql<TagGroup[]>`${tagGroupsSql({ activeOnly })}`;
}

/** Tag groups with their tags nested, in one query. */
export const tagGroupsSql = ({ activeOnly = false } = {}): Fragment => sql`
    select g.id, g.name, g.required, g.sort, g.active,
      coalesce((
        select json_agg(json_build_object('id', t.id, 'group_id', t.group_id, 'name', t.name, 'sort', t.sort, 'active', t.active)
                 order by t.sort, t.name)
        from tags t where t.group_id = g.id and ${activeOnly ? sql`t.active` : sql`true`}), '[]') as tags
    from tag_groups g
    where ${activeOnly ? sql`g.active` : sql`true`} order by g.sort, g.name`;

/** How many questions and assignments use each subtype, so the editor can warn before changes. */
export async function subtypeUsage(): Promise<Map<number, number>> {
  return subtypeUsageFrom(await sql<{ subtype_id: number; n: number }[]>`${subtypeUsageSql()}`);
}

export const subtypeUsageSql = (): Fragment => sql`select subtype_id, count(*)::int as n from questions group by subtype_id`;

export function subtypeUsageFrom(rows: { subtype_id: number; n: number }[]): Map<number, number> {
  return new Map(rows.map((r) => [r.subtype_id, r.n]));
}

// Editing (admin only; callers check the role) ---------------------------------------------

type Saved = { ok: true } | { ok: false; error: string };
const bad = (error: string): Saved => ({ ok: false, error });

export async function saveCategory(input: { id?: number; code: string; name: string; description: string; sort: number; active: boolean }): Promise<Saved> {
  const code = input.code.trim();
  const name = input.name.trim();
  if (!code || !name) return bad("A type needs a code and a name.");
  const [clash] = await sql`select 1 from categories where code = ${code} and id <> ${input.id ?? 0}`;
  if (clash) return bad(`Code ${code} is already used.`);
  if (input.id) {
    await sql`update categories set code = ${code}, name = ${name}, description = ${input.description.trim() || null},
              sort = ${input.sort}, active = ${input.active} where id = ${input.id}`;
  } else {
    await sql`insert into categories (code, name, description, sort, active)
              values (${code}, ${name}, ${input.description.trim() || null}, ${input.sort}, ${input.active})`;
  }
  return { ok: true };
}

export async function saveSubtype(input: {
  id?: number; category_id: number; code: string; name: string; keywords: string;
  verifiability: string; question_type: string; regional: boolean; sort: number; active: boolean;
}): Promise<Saved> {
  const code = input.code.trim();
  const name = input.name.trim();
  if (!code || !name) return bad("A subtype needs a code and a name.");
  if (!["V", "C", "I"].includes(input.verifiability)) return bad("Pick V, C or I.");
  if (!QUESTION_TYPES.includes(input.question_type as QuestionType)) return bad("Pick a question type.");
  const [category] = await sql`select 1 from categories where id = ${input.category_id}`;
  if (!category) return bad("Pick the type it belongs to.");
  const [clash] = await sql`select 1 from subtypes where code = ${code} and id <> ${input.id ?? 0}`;
  if (clash) return bad(`Code ${code} is already used.`);
  if (input.id) {
    const [current] = await sql<{ category_id: number }[]>`select category_id from subtypes where id = ${input.id}`;
    if (current && current.category_id !== input.category_id) {
      const [used] = await sql`select 1 from questions where subtype_id = ${input.id}`;
      if (used) return bad("Questions use this subtype, so it can't move to another type.");
    }
    await sql`update subtypes set category_id = ${input.category_id}, code = ${code}, name = ${name},
              keywords = ${input.keywords.trim() || null}, verifiability = ${input.verifiability},
              question_type = ${input.question_type}, regional = ${input.regional}, sort = ${input.sort}, active = ${input.active} where id = ${input.id}`;
  } else {
    await sql`insert into subtypes (category_id, code, name, keywords, verifiability, question_type, regional, sort, active)
              values (${input.category_id}, ${code}, ${name}, ${input.keywords.trim() || null}, ${input.verifiability},
                      ${input.question_type}, ${input.regional}, ${input.sort}, ${input.active})`;
  }
  return { ok: true };
}

export async function saveTagGroup(input: { id?: number; name: string; required: boolean; sort: number; active: boolean }): Promise<Saved> {
  const name = input.name.trim();
  if (!name) return bad("Give the group a name.");
  const [clash] = await sql`select 1 from tag_groups where lower(name) = lower(${name}) and id <> ${input.id ?? 0}`;
  if (clash) return bad("That group already exists.");
  if (input.id) {
    await sql`update tag_groups set name = ${name}, required = ${input.required}, sort = ${input.sort}, active = ${input.active}
              where id = ${input.id}`;
  } else {
    await sql`insert into tag_groups (name, required, sort, active) values (${name}, ${input.required}, ${input.sort}, ${input.active})`;
  }
  return { ok: true };
}

export async function saveTag(input: { id?: number; group_id: number; name: string; sort: number; active: boolean }): Promise<Saved> {
  const name = input.name.trim();
  if (!name) return bad("Give the tag a name.");
  const [clash] = await sql`select 1 from tags where group_id = ${input.group_id} and lower(name) = lower(${name}) and id <> ${input.id ?? 0}`;
  if (clash) return bad("That tag already exists in this group.");
  if (input.id) {
    await sql`update tags set name = ${name}, sort = ${input.sort}, active = ${input.active} where id = ${input.id}`;
  } else {
    await sql`insert into tags (group_id, name, sort, active) values (${input.group_id}, ${name}, ${input.sort}, ${input.active})`;
  }
  return { ok: true };
}

// Deleting -------------------------------------------------------------------------------

async function uncategorised(tx: Tx) {
  const [row] = await tx<{ category_id: number; subtype_id: number }[]>`
    select c.id as category_id, s.id as subtype_id from categories c join subtypes s on s.category_id = c.id
    where c.system and s.system limit 1`;
  if (!row) throw new Error("The built-in Uncategorised type is missing; run the database migrations.");
  return row;
}

/**
 * Deletes a subtype. Its questions move to the built-in Uncategorised type,
 * remembering the subtype they came from, and topics assigned to it move too.
 */
export async function deleteSubtype(id: number): Promise<{ ok: true; questions: number; topics: number } | { ok: false; error: string }> {
  return sql.begin(async (tx) => {
    const [subtype] = await tx<{ code: string; name: string; system: boolean }[]>`
      select code, name, system from subtypes where id = ${id} for update`;
    if (!subtype) return { ok: false as const, error: "Subtype not found." };
    if (subtype.system) return { ok: false as const, error: "The Uncategorised subtype can't be deleted." };
    const target = await uncategorised(tx);
    const moved = await tx`
      update questions set subtype_id = ${target.subtype_id},
        former_subtype = coalesce(former_subtype, ${`${subtype.code} ${subtype.name}`}), updated_at = now()
      where subtype_id = ${id}`;
    const topics = await tx`
      update assignments set subtype_id = ${target.subtype_id}, category_id = ${target.category_id}
      where subtype_id = ${id}`;
    await tx`delete from subtypes where id = ${id}`;
    return { ok: true as const, questions: moved.count, topics: topics.count };
  });
}

/** Deletes a type once its subtypes are gone. Whole-type topics move to Uncategorised. */
export async function deleteCategory(id: number): Promise<Saved & { topics?: number }> {
  return sql.begin(async (tx) => {
    const [category] = await tx<{ system: boolean }[]>`select system from categories where id = ${id} for update`;
    if (!category) return bad("Type not found.");
    if (category.system) return bad("The Uncategorised type can't be deleted.");
    const [{ n }] = await tx<{ n: number }[]>`select count(*)::int as n from subtypes where category_id = ${id}`;
    if (n > 0) return bad("Delete this type's subtypes first (their questions move to Uncategorised).");
    const target = await uncategorised(tx);
    const topics = await tx`update assignments set category_id = ${target.category_id} where category_id = ${id}`;
    await tx`delete from categories where id = ${id}`;
    return { ok: true as const, topics: topics.count };
  });
}

export type MovedQuestion = {
  ok: true;
  from: string;
  to: string;
  /** The setter has no topic in the question's sprint that covers the new subtype, so it stays filed under its old topic. */
  noTopic: boolean;
};

/**
 * Files a question under another subtype, which gives it a new code. A question not yet sent for checking
 * takes the new subtype's verifiability; one already checked keeps the
 * verifiability it was checked under.
 *
 * The question also moves to the setter's topic in that sprint that covers the new
 * subtype, so it counts toward that topic. Its checkers stay the same (they're
 * the question's, not the topic's). Its current topic is kept if it still covers the subtype; otherwise a topic
 * on exactly that subtype is preferred to a whole-type one.
 */
export async function moveQuestionToSubtype(questionId: string, subtypeId: number): Promise<MovedQuestion | { ok: false; error: string }> {
  return sql.begin(async (tx) => {
    const [subtype] = await tx<{ verifiability: string; category_id: number }[]>`
      select verifiability, category_id from subtypes where id = ${subtypeId}`;
    if (!subtype) return { ok: false as const, error: "Pick a subtype." };
    const [q] = await tx<{ code: string; sprint_id: number; author_id: string; assignment_id: number }[]>`
      select code, sprint_id, author_id, assignment_id from questions where id = ${questionId} for update`;
    if (!q) return { ok: false as const, error: "Question not found." };
    const [topic] = await tx<{ id: number }[]>`
      select id from assignments
      where sprint_id = ${q.sprint_id} and annotator_id = ${q.author_id}
        and (subtype_id = ${subtypeId} or (subtype_id is null and category_id = ${subtype.category_id}))
      order by id = ${q.assignment_id} desc, subtype_id is null, id
      limit 1`;
    // The database gives the question a new code for its new subtype.
    const [row] = await tx<{ to: string }[]>`
      update questions set subtype_id = ${subtypeId}, assignment_id = ${topic?.id ?? q.assignment_id},
        verifiability = case when status = 'written' then ${subtype.verifiability} else verifiability end,
        former_subtype = null, updated_at = now()
      where id = ${questionId}
      returning code as to`;
    return { ok: true as const, from: q.code, to: row.to, noTopic: !topic };
  });
}
