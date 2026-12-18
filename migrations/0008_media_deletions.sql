CREATE TABLE media_deletions (
  id TEXT PRIMARY KEY NOT NULL
) STRICT;

CREATE INDEX products_by_cover ON products(cover_id) WHERE cover_id IS NOT NULL;

-- Commit the removal from the library and the R2 cleanup request together.
CREATE TRIGGER queue_media_deletion AFTER DELETE ON media
BEGIN
  INSERT INTO media_deletions(id) VALUES(OLD.id);
END;

-- Keep the promoted cover out of the additional photos.
CREATE TRIGGER remove_promoted_cover_from_gallery AFTER UPDATE OF cover_id ON products
WHEN NEW.cover_id IS NOT NULL AND NEW.cover_id IS NOT OLD.cover_id
BEGIN
  DELETE FROM product_images WHERE product_id=NEW.id AND media_id=NEW.cover_id;
END;

CREATE TRIGGER detach_deleted_media BEFORE DELETE ON media
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM products p
    WHERE (p.cover_id=OLD.id OR EXISTS (
      SELECT 1 FROM product_images WHERE product_id=p.id AND media_id=OLD.id
    ))
    AND (p.cover_id IS NULL OR p.cover_id=OLD.id)
    AND NOT EXISTS (
      SELECT 1 FROM product_images WHERE product_id=p.id AND media_id<>OLD.id
    )
  ) THEN RAISE(ABORT, 'media_last_photo') END;

  UPDATE products SET
    cover_id=CASE WHEN cover_id=OLD.id THEN (
      SELECT media_id FROM product_images WHERE product_id=products.id AND media_id<>OLD.id
      ORDER BY position LIMIT 1
    ) ELSE cover_id END,
    revision=revision+1,
    updated_at=CURRENT_TIMESTAMP
  WHERE cover_id=OLD.id OR id IN (SELECT product_id FROM product_images WHERE media_id=OLD.id);

  DELETE FROM product_images WHERE media_id=OLD.id;
END;
