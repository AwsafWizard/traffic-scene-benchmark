-- Named, fixed lists of questions, such as a hard subset picked from a benchmark run, so the
-- Benchmark, Answers and Export pages can filter by them. A list is frozen when it is made: it
-- doesn't follow later answer-key changes, and a question deleted later simply leaves it.
create table question_lists (
  name text primary key check (name ~ '^[a-z0-9_-]{1,60}$'),
  description text not null check (length(description) between 1 and 1000),
  created_at timestamptz not null default now()
);

create table question_list_items (
  list text not null references question_lists (name) on delete cascade,
  question_id uuid not null references questions (id) on delete cascade,
  primary key (list, question_id)
);
create index question_list_items_question on question_list_items (question_id);

alter table question_lists enable row level security;
alter table question_list_items enable row level security;
