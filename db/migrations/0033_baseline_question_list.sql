-- A baseliner can be limited to one question list (see 0032_question_lists.sql), such as
-- hard_1124, the final dataset. Their questions are then the accepted multiple-choice ones
-- that are both on the list and in their types. Null: no list, every accepted question.
alter table human_baseliners add column list text references question_lists (name);
