-- The admin's own blind answer to a question.
--
-- The admin's question page hides the setter's answer, the checkers' and the
-- models' answers until the admin has picked one themselves. The pick is kept so
-- the page stays revealed afterwards. A setter's edit clears it, so the admin
-- answers the new version blind as well.

create table admin_answers (
  question_id uuid primary key references questions (id) on delete cascade,
  -- An option id, 'none' (none of these is correct) or 'cant_tell'.
  choice text not null,
  answered_at timestamptz not null default now()
);
