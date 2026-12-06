-- Questions the admin moved to another subtype used to stay filed under the topic
-- they were written in, so they kept counting toward that topic on the sprint page
-- (and that topic's checkers kept checking them).
--
-- Moving a question now also moves it to its setter's topic that covers the new
-- subtype. This re-files questions moved before that: each question whose subtype
-- its topic doesn't cover moves to its setter's topic in the same sprint that does,
-- preferring a topic on exactly that subtype to a whole-type one. A question whose
-- setter has no such topic stays where it is.

with misfiled as (
  select q.id,
    (select a.id from assignments a
     where a.sprint_id = q.sprint_id and a.annotator_id = q.author_id
       and (a.subtype_id = q.subtype_id or (a.subtype_id is null and a.category_id = st.category_id))
     order by a.subtype_id is null, a.id
     limit 1) as topic_id
  from questions q
  join assignments cur on cur.id = q.assignment_id
  join subtypes st on st.id = q.subtype_id
  where not (cur.subtype_id = q.subtype_id or (cur.subtype_id is null and cur.category_id = st.category_id))
)
update questions q set assignment_id = m.topic_id
from misfiled m
where q.id = m.id and m.topic_id is not null;
