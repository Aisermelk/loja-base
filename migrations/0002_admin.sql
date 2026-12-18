CREATE TABLE admin_sessions (
  digest TEXT PRIMARY KEY NOT NULL,
  credential TEXT NOT NULL,
  expires INTEGER NOT NULL
) STRICT;
CREATE INDEX sessions_expiry ON admin_sessions(expires);

CREATE TABLE login_limits (
  client TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL,
  expires INTEGER NOT NULL
) STRICT;

CREATE TABLE store_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  slogan TEXT NOT NULL,
  instagram TEXT NOT NULL,
  low_stock INTEGER NOT NULL CHECK (low_stock BETWEEN 0 AND 9999)
) STRICT;

CREATE TABLE media (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  bytes INTEGER NOT NULL CHECK (bytes BETWEEN 1 AND 5242880),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

ALTER TABLE products ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN updated_at TEXT;
ALTER TABLE products ADD COLUMN cover_id TEXT REFERENCES media(id);
UPDATE products SET updated_at = created_at;
CREATE INDEX products_updated ON products(updated_at DESC, id DESC);

-- An outdated form must roll back the entire edit, including new variants.
CREATE TRIGGER check_revision BEFORE UPDATE OF revision ON products
WHEN NEW.revision <> OLD.revision + 1
BEGIN
  SELECT RAISE(ABORT, 'stale_product');
END;

CREATE TABLE stock_movements (
  id INTEGER PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  variant_id TEXT NOT NULL REFERENCES variants(id),
  delta INTEGER NOT NULL CHECK (delta <> 0 AND abs(delta) <= 999999),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 160),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX movements_variant ON stock_movements(variant_id, id DESC);

-- A movement and its balance change are one atomic write.
CREATE TRIGGER move_stock AFTER INSERT ON stock_movements
BEGIN
  UPDATE variants SET stock = stock + NEW.delta WHERE id = NEW.variant_id;
END;
