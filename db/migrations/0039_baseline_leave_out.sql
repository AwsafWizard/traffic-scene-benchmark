-- An annotator can be left out of the human baseline, such as someone who ran the project
-- rather than taking part. Their blind answers stay where they are and still count for
-- checking, agreement and the Annotators pages. A row can now be there for this alone.
alter table annotator_backgrounds add column in_baseline boolean not null default true;
alter table annotator_backgrounds alter column background drop not null;
