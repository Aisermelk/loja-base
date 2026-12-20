-- Vídeo opcional no banner (Destaques) e no bloco Sobre. O arquivo fica no R2 como o vídeo do produto;
-- ao trocar ou apagar, entra na fila de remoção.
ALTER TABLE storefront_highlights ADD COLUMN video_id TEXT;
CREATE UNIQUE INDEX storefront_highlights_video ON storefront_highlights(video_id) WHERE video_id IS NOT NULL;
ALTER TABLE store_about ADD COLUMN video_id TEXT;

CREATE TRIGGER queue_replaced_highlight_video AFTER UPDATE OF video_id ON storefront_highlights
WHEN OLD.video_id IS NOT NULL AND OLD.video_id IS NOT NEW.video_id
BEGIN
  INSERT OR IGNORE INTO media_deletions(id) VALUES (OLD.video_id);
END;
CREATE TRIGGER queue_deleted_highlight_video AFTER DELETE ON storefront_highlights
WHEN OLD.video_id IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO media_deletions(id) VALUES (OLD.video_id);
END;
CREATE TRIGGER queue_replaced_about_video AFTER UPDATE OF video_id ON store_about
WHEN OLD.video_id IS NOT NULL AND OLD.video_id IS NOT NEW.video_id
BEGIN
  INSERT OR IGNORE INTO media_deletions(id) VALUES (OLD.video_id);
END;
