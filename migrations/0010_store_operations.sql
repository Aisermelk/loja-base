CREATE TABLE categories (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE
) STRICT;

CREATE TABLE tags (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE
) STRICT;

ALTER TABLE products ADD COLUMN category_id TEXT REFERENCES categories(id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN feature_banner_id TEXT REFERENCES media(id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN deleted_at TEXT;
CREATE INDEX products_category ON products(category_id) WHERE category_id IS NOT NULL;
CREATE INDEX products_feature_banner ON products(feature_banner_id) WHERE feature_banner_id IS NOT NULL;

CREATE TABLE product_tags (
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY(product_id, tag_id)
) STRICT;
CREATE INDEX tags_products ON product_tags(tag_id);

CREATE TABLE integration_settings (
  name TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
) STRICT;

CREATE TABLE state_freight (
  state TEXT PRIMARY KEY NOT NULL CHECK(length(state)=2),
  cents INTEGER NOT NULL CHECK(cents BETWEEN 0 AND 99999999),
  days INTEGER NOT NULL CHECK(days BETWEEN 1 AND 90)
) STRICT;

CREATE TABLE customer_crm (
  customer_id TEXT PRIMARY KEY NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  stage TEXT NOT NULL CHECK(stage IN ('novo','contato','qualificado','cliente')),
  notes TEXT NOT NULL
) STRICT;

CREATE TABLE leads (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  phone TEXT NOT NULL,
  stage TEXT NOT NULL CHECK(stage IN ('novo','contato','qualificado','cliente')),
  notes TEXT NOT NULL
) STRICT;

CREATE TRIGGER protect_deleted_product BEFORE UPDATE OF revision ON products
WHEN OLD.deleted_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'deleted_product');
END;
