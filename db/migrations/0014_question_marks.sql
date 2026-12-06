-- Marks a setter draws on the image for a question: boxes and pen strokes that
-- point at what the question is about.
--
-- A JSON array of shapes (see src/server/marks.ts), with coordinates as fractions
-- of the image's width and height:
--   {"kind": "box", "color": "red", "x": 0.1, "y": 0.2, "w": 0.3, "h": 0.15}
--   {"kind": "pen", "color": "cyan", "points": [[0.1, 0.2], [0.12, 0.25], ...]}
--
-- They belong to the question, not the image, since one image can carry several
-- questions about different things. Checkers and the admin see them over the
-- image; models get them drawn into it.

alter table questions add column marks jsonb not null default '[]'::jsonb;
