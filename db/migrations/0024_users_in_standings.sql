-- Whether an annotator is on the standings. The admin picks; everyone is on by default.
alter table users add column in_standings boolean not null default true;
