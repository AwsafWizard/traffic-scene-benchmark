-- Sprints in grounding (verifying) no longer block each other or the one being
-- written: several can be checked at once, alongside one in its writing stage.
--
-- Only writing stays one at a time, so a setter always writes for one sprint.
-- This replaces sprints_one_live, which allowed one writing or verifying sprint.
create unique index sprints_one_writing on sprints ((true)) where status = 'writing';
drop index sprints_one_live;
