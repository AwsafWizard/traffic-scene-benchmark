-- Expert sprints: a few hard questions each, on any topic, scored only on the models they fool.
--
-- kind          'standard' (topics and targets, as before) or 'expert'
-- expert_quota  in an expert sprint, how many questions each expert writes
--
-- An expert's topic is open: an assignment with no type and no subtype, so they can
-- write on any subtype (descriptions aside, since the models' answers to those can't
-- be scored). Its target is the sprint's quota.
alter table sprints
  add column kind text not null default 'standard' check (kind in ('standard', 'expert')),
  add column expert_quota integer check (expert_quota between 1 and 100);
alter table sprints add constraint sprints_expert_quota check ((kind = 'expert') = (expert_quota is not null));

alter table assignments alter column category_id drop not null;
alter table assignments add constraint assignments_open_topic check (category_id is not null or subtype_id is null);

-- How each model did on each type before an expert sprint's writing started: accepted
-- multiple-choice questions from every other sprint, each model's latest answer. Frozen
-- when writing starts, so what fooling a model on a type is worth is known up front:
-- the model's accuracy there (see src/app/standings/score.ts).
create table expert_baselines (
  sprint_id integer not null references sprints (id) on delete cascade,
  model_id integer not null references models (id) on delete cascade,
  category_id integer not null references categories (id) on delete cascade,
  answered integer not null check (answered > 0),
  correct integer not null check (correct between 0 and answered),
  primary key (sprint_id, model_id, category_id)
);

-- Like every table: closed to Supabase's public API (the app connects as the owner).
alter table expert_baselines enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on expert_baselines from anon, authenticated';
  end if;
end $$;
