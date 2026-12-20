-- The Benchmark page's snapshot (data/benchmark-results.json, from scripts/bench/site-data.py).
-- It holds every model's answer and the answer keys, so it stays out of the public repo; it
-- lives here instead, and each build writes it to data/ before `next build`
-- (scripts/bench/snapshot.mts). Kept as text, so the file comes back byte for byte.
create table benchmark_snapshot (
  id smallint primary key default 1 check (id = 1),
  data text not null,
  updated_at timestamptz not null default now()
);

alter table benchmark_snapshot enable row level security;
