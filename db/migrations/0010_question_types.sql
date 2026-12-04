-- Question types, chosen per subtype.
--
-- Every question in a subtype has the same type:
--   mcq          multiple choice, 2 to 5 options (as before)
--   true_false   a statement with the fixed options True and False
--   description  an open answer the setter writes in their own words
--
-- Like verifiability, a question copies its subtype's type when it is written,
-- so changing a subtype's type later doesn't reshape questions already written.
--
-- A description question stores the setter's answer as its single option. A
-- checker types their own answer blind (blind_choice 'typed', the text in
-- blind_note), then sees the setter's and says whether they mean the same.

alter table subtypes add column question_type text not null default 'mcq'
  check (question_type in ('mcq', 'true_false', 'description'));

alter table questions add column question_type text not null default 'mcq'
  check (question_type in ('mcq', 'true_false', 'description'));

-- 'same': a checker's typed answer means the same as the setter's.
alter table checks drop constraint checks_judgment_check;
alter table checks add constraint checks_judgment_check check (judgment in
  ('setter_mistake', 'misread', 'agree', 'disagree', 'all_agree', 'not_all_agree', 'same'));

-- The admin's own typed answer on a description question.
alter table admin_answers add column note text;
