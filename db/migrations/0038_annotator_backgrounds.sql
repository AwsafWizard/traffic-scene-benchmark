-- What an annotator brings to the questions, so their blind answers (checks.blind_choice)
-- can sit in the human baseline next to the baseliners' groups:
--   traffic_licensed  traffic engineering student with a driving licence
--   traffic           traffic engineering student, no licence
--   civil             passed HSC, civil engineering student, no licence
-- Set by the admin on the person's human baseline page; no row means not set yet.
create table annotator_backgrounds (
  user_id uuid primary key references users (id) on delete cascade,
  background text not null check (background in ('traffic_licensed', 'traffic', 'civil')),
  updated_at timestamptz not null default now()
);

alter table annotator_backgrounds enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on annotator_backgrounds from anon, authenticated';
  end if;
end $$;
