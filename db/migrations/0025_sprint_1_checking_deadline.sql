-- Sprint 1's grounding (checking) deadline, from the admin: 7 December 2026, 14:00 Dhaka
-- time. The app only sets deadlines before a sprint closes, so it goes in here. Sprint 1
-- is the sprint named so, or else the first one past setup (as in 0023).
with named as (
  select id from sprints
  where status <> 'setup' and substring(lower(name) from 'sprint\s*#?\s*(\d+)')::int = 1
),
target as (
  select id from named where (select count(*) from named) = 1
  union all
  select id from (select id from sprints where status <> 'setup' order by id limit 1) first_one
  where not exists (select 1 from named)
),
changed as (
  update sprints s set checking_deadline = timestamptz '2026-12-07 14:00 Asia/Dhaka'
  from target t where s.id = t.id
  returning s.id
)
insert into audit_log (actor_id, action, target, details)
select null, 'sprint.deadlines', id::text,
  jsonb_build_object('checking', timestamptz '2026-12-07 14:00 Asia/Dhaka', 'note', 'Set by migration from the admin''s notes')
from changed;
