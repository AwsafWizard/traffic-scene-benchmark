-- Grounding by question, from a team the admin picks.
--
-- Before: two checkers were drawn per topic, from every active annotator.
-- Now: the admin picks a sprint's grounding team (any annotators, writers and
-- grounders alike), then a button gives every C and I question two checkers from
-- that team at random, never the question's own setter, balanced by load. The
-- admin can change any question's checkers afterwards.
--
-- The old topic slots are carried over: their checkers join the team, written
-- questions get their topic's checkers, and questions already handed out keep
-- the checkers they have.

create table sprint_team (
  sprint_id integer not null references sprints (id) on delete cascade,
  user_id uuid not null references users (id),
  created_at timestamptz not null default now(),
  primary key (sprint_id, user_id)
);
create index sprint_team_user on sprint_team (user_id);

-- A question's two checkers. Written before verification starts; from then on
-- each slot's checker also holds the question's check, and a swap moves both.
create table question_checkers (
  question_id uuid not null references questions (id) on delete cascade,
  slot integer not null check (slot in (1, 2)),
  checker_id uuid not null references users (id),
  primary key (question_id, slot),
  unique (question_id, checker_id)
);
create index question_checkers_checker on question_checkers (checker_id);

insert into sprint_team (sprint_id, user_id)
select a.sprint_id, cs.checker_id from checker_slots cs join assignments a on a.id = cs.assignment_id
union
select sprint_id, user_id from sprint_grounders
union
select q.sprint_id, c.checker_id from checks c join questions q on q.id = c.question_id
on conflict do nothing;

insert into question_checkers (question_id, slot, checker_id)
select question_id, n, checker_id from (
  select c.question_id, c.checker_id, row_number() over (partition by c.question_id order by c.created_at, c.id) as n
  from checks c
) r where n <= 2;

insert into question_checkers (question_id, slot, checker_id)
select q.id, cs.slot, cs.checker_id
from questions q join checker_slots cs on cs.assignment_id = q.assignment_id
where q.status = 'written' and q.verifiability <> 'V' and cs.checker_id <> q.author_id
on conflict do nothing;

drop table checker_slots;
