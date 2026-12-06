-- Saving a check step in two database round trips instead of a locked transaction.
--
-- A check save reads the question and all its checks, decides the outcome in the
-- app, then writes. Instead of holding a row lock across those round trips, the
-- write only applies if the question's checks_version is still the one it read.
-- These triggers bump it whenever any of the question's checks is added, removed,
-- answered or reassigned, by any code path, so a stale decision can never land:
-- the save sees nothing changed and retries with fresh facts.

alter table questions add column checks_version integer not null default 0;

create function bump_checks_version() returns trigger language plpgsql as $$
begin
  update questions set checks_version = checks_version + 1
  where id = coalesce(new.question_id, old.question_id);
  if tg_op = 'UPDATE' and new.question_id is distinct from old.question_id then
    update questions set checks_version = checks_version + 1 where id = old.question_id;
  end if;
  return null;
end $$;

-- Opening a task (opened_at) doesn't change any decision, so it doesn't bump.
create trigger checks_version_on_change
  after update of question_id, checker_id, role, blind_choice, blind_note, judgment on checks
  for each row execute function bump_checks_version();

create trigger checks_version_on_insert_delete
  after insert or delete on checks
  for each row execute function bump_checks_version();
