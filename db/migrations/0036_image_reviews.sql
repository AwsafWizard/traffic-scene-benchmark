-- Hiding faces, number plates and phone numbers before the images are published: where the
-- detector found them, and what a person decided about each image. The images themselves
-- aren't touched; the blurred copies are made outside the app from an export of these tables.

-- What the detector found. One row per image it has been through.
--
-- width, height  the size the boxes are measured in: the original image's
-- boxes          [{"box": [x0, y0, x1, y1], "kind": "face" | "plate", "score": 0-1, "on": bool}, ...]
--                `on` is whether the box is blurred unless the reviewer says otherwise. The order
--                matters: a review points at boxes by their position here.
create table image_detections (
  image_id uuid primary key references images (id) on delete cascade,
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  boxes jsonb not null default '[]' check (jsonb_typeof(boxes) = 'array'),
  imported_at timestamptz not null default now()
);

-- What the reviewer decided. One row per image looked at; saving again overwrites it.
--
-- turned_off, turned_on  positions in image_detections.boxes switched away from their default
-- added                  [{"box": [x0, y0, x1, y1]}, ...] drawn by the reviewer, always blurred
-- flags                  reasons the image needs a decision (see src/server/imageReviewRules.ts)
-- verdict                'drop' leaves the image out of the published dataset
-- done                   false when it was saved on the way past, not finished
create table image_reviews (
  image_id uuid primary key references image_detections (image_id) on delete cascade,
  turned_off integer[] not null default '{}',
  turned_on integer[] not null default '{}',
  added jsonb not null default '[]' check (jsonb_typeof(added) = 'array'),
  flags text[] not null default '{}',
  verdict text not null default 'keep' check (verdict in ('keep', 'drop')),
  note text not null default '' check (length(note) <= 1000),
  done boolean not null default false,
  reviewed_by uuid references users (id),
  reviewed_at timestamptz not null default now()
);

alter table image_detections enable row level security;
alter table image_reviews enable row level security;
