-- Unchecked questions take their subtype's current V/C/I.
--
-- A question copies its subtype's verifiability when it's written. In
-- production, questions were written while their subtypes were set to V, and
-- the subtypes were changed afterwards, so the questions stayed V and were
-- going to skip grounding. Questions nobody has checked yet (status 'written',
-- in a sprint still being set up or written) now take their subtype's current
-- setting. Questions in Uncategorised keep theirs. Each change is logged
-- against the question, so it shows in its history.
--
-- From now on the admin does this from the sprint page, which shows how many
-- written questions differ from the taxonomy.

with old as (
  select q.id, q.verifiability as was, st.verifiability as now
  from questions q
  join subtypes st on st.id = q.subtype_id
  join sprints s on s.id = q.sprint_id
  where q.status = 'written' and not st.system and q.verifiability <> st.verifiability
    and (s.status in ('setup', 'writing') or (s.status = 'paused' and s.paused_from = 'writing'))
),
changed as (
  update questions q set verifiability = old.now, updated_at = now()
  from old where q.id = old.id
  returning q.id, old.was, old.now
)
insert into audit_log (actor_id, action, target, details)
select null, 'question.sync_verifiability', id::text, jsonb_build_object('from', was, 'to', now, 'by', 'migration 0017')
from changed;
