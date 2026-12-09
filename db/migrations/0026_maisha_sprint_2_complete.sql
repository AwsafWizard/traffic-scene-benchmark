-- Maisha completed all 55 of her Sprint 2 questions (the admin's correction; 0023 had
-- 47 of 55 from an earlier note). Nothing late. Matched as in 0023: the sprint named
-- "Sprint 2" (or else the second past setup) and the one annotator called Maisha.
with named as (
  select id, substring(lower(name) from 'sprint\s*#?\s*(\d+)')::int as n from sprints
  where status <> 'setup' and lower(name) ~ 'sprint\s*#?\s*\d+'
),
sprint_no as (
  select id, n from named
  union all
  select id, row_number() over (order by id) from sprints
  where status <> 'setup' and not exists (select 1 from named)
),
sprint as (select min(id) as id from sprint_no where n = 2 having count(*) = 1),
person as (
  select min(id::text)::uuid as id from users
  where role = 'annotator'
    and (split_part(lower(trim(display_name)), ' ', 1) = 'maisha' or lower(username) = 'maisha')
  having count(*) = 1
)
insert into standings_corrections (sprint_id, user_id, target, written_on_time, late_minutes, rejected, note)
select s.id, p.id, 55, 55, 0, null, 'Completed all 55 of 55.'
from sprint s, person p
on conflict (sprint_id, user_id) do update set
  target = excluded.target, written_on_time = excluded.written_on_time, late_minutes = excluded.late_minutes,
  note = excluded.note, updated_at = now();
