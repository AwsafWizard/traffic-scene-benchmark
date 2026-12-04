-- Grounders belong to a sprint, not to an account.
--
-- The admin adds an annotator to a sprint as a grounder from the sprint's page.
-- In that sprint they only check: they can't be given a topic there. In another
-- sprint the same person can write. Grounders can be added at any stage before the sprint
-- closes, including during verification, where the admin swaps them in as a
-- topic's checker.
--
-- Replaces the account-wide flag from 0009: anyone flagged there becomes a
-- grounder in every sprint that isn't closed and where they have no topic.

create table sprint_grounders (
  sprint_id integer not null references sprints (id) on delete cascade,
  user_id uuid not null references users (id),
  created_at timestamptz not null default now(),
  primary key (sprint_id, user_id)
);
create index sprint_grounders_user on sprint_grounders (user_id);

insert into sprint_grounders (sprint_id, user_id)
select s.id, u.id from users u cross join sprints s
where u.grounder and s.status <> 'closed'
  and not exists (select 1 from assignments a where a.sprint_id = s.id and a.annotator_id = u.id);

alter table users drop column grounder;
