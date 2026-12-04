-- Grounders: annotators who only check.
--
-- A grounder signs in like any annotator and is drawn as a checker, but is never
-- given a topic to write in. The admin can add one at any stage, including after
-- verification has started, and swap them into a topic's checker slot; the
-- checks the old checker hadn't answered yet move to them.

alter table users add column grounder boolean not null default false;
