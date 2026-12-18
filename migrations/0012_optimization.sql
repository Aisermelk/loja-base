CREATE TABLE store_optimization (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  origin TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  image_id TEXT REFERENCES media(id) ON DELETE SET NULL,
  meta_pixel TEXT NOT NULL DEFAULT '',
  google_tag TEXT NOT NULL DEFAULT '',
  analytics TEXT NOT NULL DEFAULT '',
  indexing INTEGER NOT NULL DEFAULT 1 CHECK (indexing IN (0, 1))
) STRICT;

ALTER TABLE products ADD COLUMN seo_title TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN seo_description TEXT NOT NULL DEFAULT '';
ALTER TABLE categories ADD COLUMN seo_title TEXT NOT NULL DEFAULT '';
ALTER TABLE categories ADD COLUMN seo_description TEXT NOT NULL DEFAULT '';
