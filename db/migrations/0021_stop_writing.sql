-- The admin can stop writing at any moment, however many questions are in.
--
-- Stopping locks writing for the setters (no new questions, no edits to written
-- ones) but keeps the sprint in its writing stage, so the admin can still pick the
-- grounding team and assign checkers before starting verification. The admin can
-- reopen writing until verification starts. Starting verification stops writing
-- too, if it wasn't already.
--
-- writing_ended_count is the number of questions written (not rejected) at the
-- moment writing stopped, kept as a record of where the sprint stood.
--
-- Sprints already past writing get both from when verification started.
alter table sprints
  add column writing_ended_at timestamptz,
  add column writing_ended_count integer check (writing_ended_count >= 0),
  add constraint sprints_writing_ended check ((writing_ended_at is null) = (writing_ended_count is null));

update sprints s set writing_ended_at = s.verification_started_at,
  writing_ended_count = (select count(*)::int from questions q
                         where q.sprint_id = s.id and q.status <> 'dropped' and q.created_at <= s.verification_started_at)
where s.verification_started_at is not null;
