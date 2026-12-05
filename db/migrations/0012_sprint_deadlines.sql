-- Deadlines for a sprint's two stages: writing the questions, and checking them.
--
-- Both are optional and set by the admin from the Overview page. Each shows as a
-- countdown that goes negative once it's passed, and stops when the stage ends
-- (verification starting ends writing; closing the sprint ends checking).

alter table sprints
  add column writing_deadline timestamptz,
  add column checking_deadline timestamptz;
