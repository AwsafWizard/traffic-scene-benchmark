-- A reasoning trace for a question: one sentence on why its answer is correct, citing what
-- the image shows. Kept for the questions models get wrong, as a human-checkable rationale.
--
-- source  where the current text came from: 'sheet' (the first 100, written and checked in a
--         spreadsheet), 'generated' (written by Claude from the image, question and answer, not
--         yet edited), or 'admin' (typed or edited on the admin's question page)
-- One row per question; edits overwrite it, and the audit log keeps the old text.
create table question_traces (
  question_id uuid primary key references questions (id) on delete cascade,
  trace text not null check (length(trim(trace)) between 1 and 2000),
  source text not null check (source in ('sheet', 'generated', 'admin')),
  updated_by uuid references users (id),
  updated_at timestamptz not null default now()
);

create index question_traces_source on question_traces (source);

alter table question_traces enable row level security;
