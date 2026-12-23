-- A number for every image that never changes, so people can say "I'll take 1 to 264" when
-- they split the image review, whatever each of them has filtered and whatever is added later.
--
-- Images so far are numbered with the saved question lists' first (the final dataset), then
-- the accepted questions', then the rest. New uploads carry on from the end.
alter table images add column number integer;

update images i set number = o.n
from (
  select id, row_number() over (order by
    case
      when exists (select 1 from questions q join question_list_items li on li.question_id = q.id where q.image_id = images.id) then 0
      when exists (select 1 from questions q where q.image_id = images.id and q.status = 'accepted') then 1
      else 2
    end, id) as n
  from images
) o
where o.id = i.id;

create sequence images_number_seq as integer owned by images.number;
select setval('images_number_seq', coalesce(max(number), 0) + 1, false) from images;

alter table images
  alter column number set default nextval('images_number_seq'),
  alter column number set not null,
  add constraint images_number unique (number);
