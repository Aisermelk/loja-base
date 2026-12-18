ALTER TABLE products ADD COLUMN shopee_url TEXT CHECK (shopee_url IS NULL OR length(shopee_url) BETWEEN 1 AND 500);
