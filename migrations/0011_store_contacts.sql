ALTER TABLE store_settings ADD COLUMN public_details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(public_details));
