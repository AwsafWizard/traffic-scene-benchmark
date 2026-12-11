-- 0027 again, matching the sprint by its exact name. 0027 read "Sprint 3.5" as sprint 3
-- too, found two, and so (as meant) changed nothing. Sprint 3 is the one sprint past
-- setup named exactly "Sprint 3" (any case, "#" and spacing allowed); if there isn't
-- exactly one, nothing changes.
--
-- Everyone finished all of their Sprint 3 checks in time (the admin's correction): each
-- person with checks in it gets all of them counted on time, nothing late. Checks on
-- rejected questions don't count, as in the standings. A writing correction already
-- there is kept.
with sprint as (
  select min(id) as id from sprints
  where status <> 'setup' and lower(name) ~ '^\s*sprint\s*#?\s*3\s*$'
  having count(*) = 1
),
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
