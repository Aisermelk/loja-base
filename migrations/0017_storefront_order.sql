ALTER TABLE products ADD COLUMN collection_position INTEGER CHECK (collection_position BETWEEN 1 AND 9999);

CREATE TABLE storefront_highlight_cards (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  image_id TEXT REFERENCES media(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  position INTEGER NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 9999)
) STRICT;

INSERT INTO storefront_highlight_cards (id, title, image_id, product_id, position)
SELECT id, title, image_id, product_id, position FROM storefront_highlights ORDER BY rowid;
DROP TABLE storefront_highlights;
ALTER TABLE storefront_highlight_cards RENAME TO storefront_highlights;
CREATE INDEX storefront_highlights_product ON storefront_highlights(product_id);
CREATE INDEX storefront_highlights_image ON storefront_highlights(image_id);
