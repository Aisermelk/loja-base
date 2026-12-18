ALTER TABLE products ADD COLUMN video_id TEXT;

CREATE UNIQUE INDEX products_video_id ON products(video_id) WHERE video_id IS NOT NULL;

CREATE TRIGGER queue_replaced_product_video AFTER UPDATE OF video_id ON products
WHEN OLD.video_id IS NOT NULL AND OLD.video_id IS NOT NEW.video_id
BEGIN
  INSERT OR IGNORE INTO media_deletions(id) VALUES (OLD.video_id);
END;

CREATE TRIGGER queue_deleted_product_video AFTER DELETE ON products
WHEN OLD.video_id IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO media_deletions(id) VALUES (OLD.video_id);
END;
