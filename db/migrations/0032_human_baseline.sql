-- Human baseline: ordinary people answer the benchmark's multiple-choice questions, so
-- the models can be compared with how humans actually do.
--
-- A baseliner is a third kind of account. They don't write or check: they only answer
-- accepted multiple-choice and true/false questions (never descriptions), one at a time,
-- with no feedback. The admin creates the account, puts it in one of three groups, and
-- either leaves it on every type or limits it to some types.
--
-- grp          licensed_hsc  has a driving licence and passed HSC
--              hsc           passed HSC, no driving licence
--              below_hsc     hasn't passed HSC
-- category_ids the types they answer, or null for all of them

alter table users drop constraint users_role_check;
alter table users add constraint users_role_check check (role in ('admin', 'annotator', 'baseliner'));

create table human_baseliners (
  user_id uuid primary key references users (id) on delete cascade,
  grp text not null check (grp in ('licensed_hsc', 'hsc', 'below_hsc')),
  category_ids integer[] check (category_ids is null or cardinality(category_ids) > 0),
  created_at timestamptz not null default now()
);

-- One row per person and question. It is written when the question is first shown,
-- with the option order they see (shuffled per person, as for checkers and models),
-- so a reload shows the same question in the same order. chosen_option is filled
-- in when they answer and never changes after; answered_at - shown_at is the time
-- they took.
create table human_baseline_answers (
  user_id uuid not null references users (id) on delete cascade,
  question_id uuid not null references questions (id) on delete cascade,
  option_order jsonb not null,
  chosen_option text,
  shown_at timestamptz not null default now(),
  answered_at timestamptz,
  primary key (user_id, question_id),
  check ((chosen_option is null) = (answered_at is null))
);
create index human_baseline_answers_question on human_baseline_answers (question_id);

-- Like every table: closed to Supabase's public API (the app connects as the owner).
alter table human_baseliners enable row level security;
alter table human_baseline_answers enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on human_baseliners, human_baseline_answers from anon, authenticated';
  end if;
end $$;
