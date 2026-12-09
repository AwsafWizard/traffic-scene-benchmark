-- Corrections to the standings, set by hand for a person in a sprint.
--
-- The standings work out each person's numbers from what the app recorded: when
-- each question was written, the sprint's deadline, what the admin rejected. Where
-- that record is missing or wrong (sprints run before deadlines were set, work
-- finished outside the app), a correction says what really happened. Each column
-- left null is still worked out from the data.
--
--   written_on_time  questions that count, written by the writing deadline
--   late_minutes     how long past the deadline they took to reach their target
--                    (0: not late)
--   rejected         questions the admin rejected
create table standings_corrections (
  sprint_id integer not null references sprints (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  target integer check (target > 0),
  written_on_time integer check (written_on_time >= 0),
  late_minutes integer check (late_minutes >= 0),
  rejected integer check (rejected >= 0),
  note text,
  updated_at timestamptz not null default now(),
  primary key (sprint_id, user_id)
);

-- Like every table: closed to Supabase's public API (the app connects as the owner).
alter table standings_corrections enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on standings_corrections from anon, authenticated';
  end if;
end $$;
