-- What happened in sprints 1 and 2, from the admin's notes, pinned so the standings
-- score it even where the app's record doesn't show it (no deadline set yet, questions
-- handed in outside the app, rejections made by hand). Sprint 1 and 2 are the sprints
-- named so, or else the first two past setup. People are matched by first name (the first
-- word of their name, or their username); anyone who doesn't match exactly one annotator
-- is skipped, so this never pins the wrong person.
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
facts (first_name, n, target, written_on_time, late_minutes, rejected, note) as (
  values
    ('Saian',      1, 75, 58, null::int, null::int, 'Completed 58 of 75.'),
    ('Saian',      2, 80, 16, null,      null,      'Completed 16 of 80.'),
    ('Sabbir',     1, 75, 65, 120,       null,      'About 65 of 75 in time; the rest took 2 more hours.'),
    ('Maisha',     2, 55, 47, null,      null,      'Completed 47 of 55.'),
    ('Trishanjit', 2, 80, 64, 0,         16,        '64 of 80; the other 16 were rejected by the admin.')
),
person as (
  select f.first_name, min(u.id::text)::uuid as id
  from facts f join users u on u.role = 'annotator'
    and (split_part(lower(trim(u.display_name)), ' ', 1) = lower(f.first_name) or lower(u.username) = lower(f.first_name))
  group by f.first_name having count(distinct u.id) = 1
)
insert into standings_corrections (sprint_id, user_id, target, written_on_time, late_minutes, rejected, note)
select s.id, p.id, f.target, f.written_on_time, f.late_minutes, f.rejected, f.note
from facts f join person p using (first_name)
  join (select n, min(id) as id from sprint_no group by n having count(*) = 1) s on s.n = f.n
on conflict (sprint_id, user_id) do update set
  target = excluded.target, written_on_time = excluded.written_on_time, late_minutes = excluded.late_minutes,
  rejected = excluded.rejected, note = excluded.note, updated_at = now();
