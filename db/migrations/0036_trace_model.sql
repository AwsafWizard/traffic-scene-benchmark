-- Which model wrote a generated reasoning trace (for example "Claude Opus 5.5" or
-- "Qwen3-VL-32B-Instruct (AWQ)"). Null for traces from the checked sheet and for ones the
-- admin wrote or edited: an edit makes the trace the admin's.
alter table question_traces add column model text check (model is null or length(model) between 1 and 100);
