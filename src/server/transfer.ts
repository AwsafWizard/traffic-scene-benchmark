import "server-only";
import { audit } from "./audit";
import { sql } from "./db";
import type { PausableStage, Result, SprintStatus } from "./sprints";

/**
 * Moving questions from one sprint to another.
 *
 * A moved question starts over in the new sprint: it arrives as written (not yet
 * checked), so it's assigned checkers and checked there with that sprint's
 * team. That's why the new sprint has to be set up or in its writing stage.
 * Checks from the old sprint are cleared (the audit log keeps them, so they show
 * in the question's history), as are its checkers and its place in the old
 * sprint's model-check sample. Model answers stay: the question hasn't changed.
 *
 * Each question goes to its setter's topic in the new sprint that covers its
 * subtype (one on exactly that subtype first). A setter with no such topic gets
 * one, on that subtype, with a target of the questions moved into it. The code
 * stays the same: it doesn't depend on the sprint. Rejected (dropped) questions
 * aren't moved: they'd come back to life as written.
 */
export async function transferQuestions(
  adminId: string,
  questionIds: string[],
  targetSprintId: number,
): Promise<Result & { moved?: number; newTopics?: number; skipped?: number }> {
  const ids = [...new Set(questionIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id)))];
  if (ids.length === 0) return { ok: false, error: "Pick at least one question." };
  if (ids.length > 5000) return { ok: false, error: "That's too many at once: move at most 5,000 questions in one go." };

  return sql.begin(async (tx) => {
    const [target] = await tx<{ id: number; name: string; status: SprintStatus; paused_from: PausableStage | null }[]>`
      select id, name, status, paused_from from sprints where id = ${targetSprintId} for update`;
    if (!target) return { ok: false, error: "Pick the sprint to move them to." } as Result;
    const stage = target.status === "paused" ? target.paused_from : target.status;
    if (stage !== "setup" && stage !== "writing") {
      return { ok: false, error: `“${target.name}” is past writing. Questions can only be moved into a sprint that's being set up or written, so they can be checked there.` } as Result;
    }

    const questions = await tx<{ id: string; code: string; sprint_id: number; author_id: string; author_name: string; subtype_id: number; category_id: number; status: string }[]>`
      select q.id, q.code, q.sprint_id, q.author_id, u.display_name as author_name, q.subtype_id, st.category_id, q.status
      from questions q join subtypes st on st.id = q.subtype_id join users u on u.id = q.author_id
      where q.id = any(${ids}::uuid[]) order by q.code for update of q`;
    const moving = questions.filter((q) => q.sprint_id !== targetSprintId && q.status !== "dropped");
    const skipped = questions.filter((q) => q.sprint_id !== targetSprintId && q.status === "dropped").length;
    if (moving.length === 0) {
      return { ok: false, error: skipped ? "Rejected questions can't be moved." : `Those questions are already in “${target.name}”.` } as Result;
    }

    const grounders = await tx<{ user_id: string }[]>`
      select user_id from sprint_grounders where sprint_id = ${targetSprintId} and user_id = any(${[...new Set(moving.map((q) => q.author_id))]}::uuid[])`;
    if (grounders.length) {
      const names = [...new Set(moving.filter((q) => grounders.some((g) => g.user_id === q.author_id)).map((q) => q.author_name))];
      return {
        ok: false,
        error: `${names.join(", ")} ${names.length === 1 ? "is a grounder" : "are grounders"} in “${target.name}”, so they can't have questions there. Leave their questions out, or remove them as grounders first.`,
      } as Result;
    }

    const topics = await tx<{ id: number; annotator_id: string; category_id: number; subtype_id: number | null }[]>`
      select id, annotator_id, category_id, subtype_id from assignments where sprint_id = ${targetSprintId}`;
    const topicFor = (q: (typeof moving)[number]) =>
      topics.find((t) => t.annotator_id === q.author_id && t.subtype_id === q.subtype_id) ??
      topics.find((t) => t.annotator_id === q.author_id && t.subtype_id === null && t.category_id === q.category_id);

    // New topics for setters who have none on these subtypes, sized to what's moving in.
    const needed = new Map<string, { annotator_id: string; category_id: number; subtype_id: number; target: number }>();
    for (const q of moving) {
      if (topicFor(q)) continue;
      const key = `${q.author_id}:${q.subtype_id}`;
      const entry = needed.get(key) ?? { annotator_id: q.author_id, category_id: q.category_id, subtype_id: q.subtype_id, target: 0 };
      entry.target += 1;
      needed.set(key, entry);
    }
    if (needed.size) {
      const created = await tx<{ id: number; annotator_id: string; category_id: number; subtype_id: number }[]>`
        insert into assignments (sprint_id, annotator_id, category_id, subtype_id, target)
        select ${targetSprintId}, annotator_id, category_id, subtype_id, target
        from jsonb_to_recordset(${tx.json([...needed.values()])}) as r(annotator_id uuid, category_id int, subtype_id int, target int)
        returning id, annotator_id, category_id, subtype_id`;
      topics.push(...created);
    }

    const movingIds = moving.map((q) => q.id);
    const oldChecks = await tx<{ question_id: string; checker_id: string; role: string | null; blind_choice: string | null; blind_note: string | null; judgment: string | null; judgment_reason: string | null; odd_one: string | null }[]>`
      delete from checks where question_id = any(${movingIds}::uuid[])
      returning question_id, checker_id, role, blind_choice, blind_note, judgment, judgment_reason, odd_one`;
    await tx`delete from question_checkers where question_id = any(${movingIds}::uuid[])`;
    await tx`delete from model_samples where question_id = any(${movingIds}::uuid[])`;

    const rows = moving.map((q) => ({ id: q.id, assignment_id: topicFor(q)!.id }));
    await tx`
      update questions q set sprint_id = ${targetSprintId}, assignment_id = r.assignment_id,
        status = 'written', resolution = null, updated_at = now()
      from jsonb_to_recordset(${tx.json(rows)}) as r(id uuid, assignment_id int)
      where q.id = r.id`;

    // One audit entry per question, so it shows in that question's history.
    const entries = moving.map((q) => ({
      target: q.id,
      details: { from_sprint: q.sprint_id, to_sprint: targetSprintId, status_before: q.status, old_checks: oldChecks.filter((c) => c.question_id === q.id) },
    }));
    await tx`insert into audit_log (actor_id, action, target, details)
             select ${adminId}, 'question.transfer', target, details
             from jsonb_to_recordset(${tx.json(entries)}) as r(target text, details jsonb)`;
    await audit(adminId, "sprint.transfer_in", targetSprintId, { questions: moving.length, newTopics: needed.size, skipped }, tx);
    return { ok: true, moved: moving.length, newTopics: needed.size, skipped } as Result;
  });
}
