-- The admin's Accept no longer skips grounding before verification.
--
-- Accepting a question that hadn't been checked yet used to settle it for good,
-- so it never went to checkers. In production every Sprint 1 question was
-- accepted that way during writing, as a review pass, and grounding had nothing
-- left to assign. Now Accept (or Fix) on an unchecked question only marks it as
-- reviewed by the admin; it stays written and goes to grounding like any other.
--
-- Questions accepted that way before this change go back to written, marked as
-- reviewed at the time they were accepted: never checked (no checks), in a
-- sprint being set up or written right now. Paused sprints are left as they
-- are. The admin's own answers are kept. Each change is logged against the
-- question, so it shows in its history.

alter table questions add column admin_reviewed_at timestamptz;

with returning_q as (
  select q.id, q.resolution, q.updated_at
  from questions q join sprints s on s.id = q.sprint_id
  where q.status = 'accepted' and q.resolution in ('admin_accepted', 'admin_fixed')
    and not exists (select 1 from checks c where c.question_id = q.id)
    and s.status in ('setup', 'writing')
),
changed as (
  update questions q set status = 'written', resolution = null, admin_reviewed_at = r.updated_at, updated_at = now()
  from returning_q r where q.id = r.id
  returning q.id, r.resolution
)
insert into audit_log (actor_id, action, target, details)
select null, 'question.back_to_grounding', id::text,
  jsonb_build_object('from', 'accepted', 'resolution', resolution, 'by', 'migration 0018')
from changed;
