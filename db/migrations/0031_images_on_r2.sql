-- Scene images move from Cloudinary to the R2 bucket that holds the videos, under
-- images/<uploader id>/<uuid>, with a small copy beside each at <key>-thumb for
-- lists. Cloudinary rows keep working until scripts/move-images-to-r2.mts has
-- copied them across; it rewrites each row as it goes.
--
-- storage_key  for 'r2', the object key in R2_BUCKET
-- version      for 'r2', the object's ETag when it was recorded
alter table images drop constraint images_storage_check;
alter table images add constraint images_storage_check check (storage in ('cloudinary', 'r2', 'local'));
