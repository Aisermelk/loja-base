ALTER TABLE variants ADD COLUMN removed_at TEXT;

CREATE TRIGGER order_item_active_variant BEFORE INSERT ON order_items
WHEN EXISTS (SELECT 1 FROM variants WHERE id=NEW.variant_id AND removed_at IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT,'checkout_changed');
END;
