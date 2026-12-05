-- A sprint in writing or verifying can be paused, so the admin can run another
-- sprint while it's on hold.
--
-- A paused sprint has status 'paused', so it isn't live: it doesn't hold the
-- one-live-sprint index (sprints_one_live), and annotators can't see, write or
-- check in it. paused_from remembers the stage it was in, which resuming puts
-- it back to. Resuming is refused while another sprint is live.

alter table sprints drop constraint sprints_status_check;
alter table sprints
  add constraint sprints_status_check check (status in ('setup', 'writing', 'paused', 'verifying', 'closed')),
  add column paused_from text check (paused_from in ('writing', 'verifying')),
  add column paused_at timestamptz,
  add constraint sprints_paused_from check ((status = 'paused') = (paused_from is not null));
