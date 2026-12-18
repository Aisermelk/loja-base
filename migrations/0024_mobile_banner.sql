ALTER TABLE store_settings ADD COLUMN mobile_banner_id TEXT REFERENCES media(id) ON DELETE SET NULL;
