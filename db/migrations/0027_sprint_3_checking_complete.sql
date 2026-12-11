-- Everyone finished all of their Sprint 3 checks in time (the admin's correction): the
-- app's record shows some unfinished or late. Checking corrections are new columns, set
-- like the writing ones; null still means "work it out from the data".
--
--   checked_on_time        checks finished by the checking deadline
--   checking_late_minutes  how long past the deadline they took to finish (0: not late)
alter table standings_corrections
  add column if not exists checked_on_time integer check (checked_on_time >= 0),
  add column if not exists checking_late_minutes integer check (checking_late_minutes >= 0);

-- Sprint 3 is the sprint named so, or else the third past setup (as in 0023). Each person
-- with checks in it gets all of them counted on time, nothing late. Checks on rejected
-- questions don't count, as in the standings. A writing correction already there is kept.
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
sprint as (select min(id) as id from sprint_no where n = 3 having count(*) = 1),
given as (
  select q.sprint_id, c.checker_id as user_id, count(*)::int as checks
  from checks c join questions q on q.id = c.question_id join sprint s on s.id = q.sprint_id
  where q.status <> 'dropped'
  group by 1, 2
)
insert into standings_corrections (sprint_id, user_id, checked_on_time, checking_late_minutes, note)
select sprint_id, user_id, checks, 0, 'Checked all of their Sprint 3 questions in time.'
from given
on conflict (sprint_id, user_id) do update set
  checked_on_time = excluded.checked_on_time, checking_late_minutes = excluded.checking_late_minutes,
  note = coalesce(standings_corrections.note, excluded.note), updated_at = now();
