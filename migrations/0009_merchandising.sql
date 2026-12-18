ALTER TABLE products ADD COLUMN compare_at_cents INTEGER
  CHECK(compare_at_cents IS NULL OR compare_at_cents BETWEEN price_cents + 1 AND 99999999);
ALTER TABLE products ADD COLUMN is_featured INTEGER NOT NULL DEFAULT 0 CHECK(is_featured IN (0,1));
ALTER TABLE store_settings ADD COLUMN banner_id TEXT REFERENCES media(id) ON DELETE SET NULL;
