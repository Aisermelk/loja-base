-- Preço em centavos. O saldo é individual para cada combinação de cor e tamanho.
CREATE TABLE products (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  price_cents INTEGER NOT NULL CHECK (price_cents BETWEEN 1 AND 99999999),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE variants (
  id TEXT PRIMARY KEY NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  sku TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(sku)) BETWEEN 1 AND 48),
  color TEXT NOT NULL CHECK (length(trim(color)) BETWEEN 1 AND 40),
  size TEXT NOT NULL CHECK (length(trim(size)) BETWEEN 1 AND 16),
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock BETWEEN 0 AND 999999),
  UNIQUE (product_id, color, size)
) STRICT;

CREATE INDEX products_recent ON products(created_at DESC, id DESC);
