-- The admin's private bookmarks: a star on any question, with an optional note.
--
-- Kept in its own table rather than on questions, so it can never reach the
-- annotators' pages (which read question rows) and starring a question doesn't
-- touch its updated_at. A row with no star and no note is deleted, not kept.

create table question_stars (
  question_id uuid primary key references questions (id) on delete cascade,
  starred boolean not null default false,
  note text,
  updated_at timestamptz not null default now()
);

-- Like every table: closed to Supabase's public API (the app connects as the owner).
alter table question_stars enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on question_stars from anon, authenticated';
  end if;
end $$;
