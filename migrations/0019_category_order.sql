ALTER TABLE categories ADD COLUMN storefront_position INTEGER CHECK (storefront_position BETWEEN 1 AND 9999);
