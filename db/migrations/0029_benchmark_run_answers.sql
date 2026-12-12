-- Model answers from an offline benchmark run (scripts/bench/run.mts through OpenRouter),
-- loaded by scripts/bench/import-answers.mts. run names the run (null for answers the app
-- recorded itself); cost is what the provider billed in US dollars; served_by is the
-- provider OpenRouter routed the call to. One answer per question, model and run, so
-- importing a run twice changes nothing.
alter table model_answers
  add column run text,
  add column cost numeric,
  add column served_by text;

create unique index model_answers_run on model_answers (run, model_id, question_id) where run is not null;
