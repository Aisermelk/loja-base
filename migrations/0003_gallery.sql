-- A capa continua em products.cover_id. As fotos adicionais são opcionais.
CREATE TABLE product_images (
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL REFERENCES media(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 7),
  PRIMARY KEY (product_id, media_id),
  UNIQUE (product_id, position)
) STRICT;
CREATE INDEX images_by_media ON product_images(media_id);
CREATE INDEX published_by_cover ON products(cover_id) WHERE status = 'published';
CREATE INDEX published_recent ON products(created_at DESC, id DESC) WHERE status = 'published';
