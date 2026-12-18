ALTER TABLE categories ADD COLUMN is_featured INTEGER NOT NULL DEFAULT 0 CHECK (is_featured IN (0, 1));

CREATE TABLE storefront_highlights (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  image_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  position INTEGER NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 9999)
) STRICT;
CREATE INDEX storefront_highlights_product ON storefront_highlights(product_id);
CREATE INDEX storefront_highlights_image ON storefront_highlights(image_id);

INSERT INTO storefront_highlights(id,title,image_id,product_id,position)
SELECT id,name,feature_banner_id,id,0 FROM products
WHERE status='published' AND deleted_at IS NULL AND is_featured=1 AND feature_banner_id IS NOT NULL;
