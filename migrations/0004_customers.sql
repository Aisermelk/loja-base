CREATE TABLE customers (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 2 AND 100),
  email TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(email) BETWEEN 3 AND 254),
  phone TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  recovery_hash TEXT NOT NULL,
  reset_hash TEXT,
  reset_expires INTEGER,
  cart TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE customer_sessions (
  digest TEXT PRIMARY KEY NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
) STRICT;
CREATE INDEX customer_session_owner ON customer_sessions(customer_id);
CREATE INDEX customer_session_expiry ON customer_sessions(expires);

-- Revogação e troca de senha ocorrem juntas, inclusive em caso de recuperação.
CREATE TRIGGER invalidate_sessions AFTER UPDATE OF password_hash ON customers
BEGIN
  DELETE FROM customer_sessions WHERE customer_id=NEW.id;
END;

CREATE TABLE addresses (
  id TEXT PRIMARY KEY NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL,
  postal_code TEXT NOT NULL CHECK(length(postal_code)=8),
  street TEXT NOT NULL,
  number TEXT NOT NULL,
  extra TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT NOT NULL CHECK(length(state)=2),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1))
) STRICT;
CREATE INDEX address_owner ON addresses(customer_id);
CREATE UNIQUE INDEX one_default_address ON addresses(customer_id) WHERE is_default=1;
CREATE TRIGGER default_address_after_delete AFTER DELETE ON addresses WHEN OLD.is_default=1
BEGIN
  UPDATE addresses SET is_default=1 WHERE id=(
    SELECT id FROM addresses WHERE customer_id=OLD.customer_id ORDER BY rowid LIMIT 1
  );
END;

-- Pedidos e itens ficam independentes de alterações futuras no catálogo.
CREATE TABLE orders (
  id TEXT PRIMARY KEY NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('pending','paid','preparing','shipped','delivered','cancelled','refunded')),
  total_cents INTEGER NOT NULL CHECK(total_cents>=0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX customer_orders ON orders(customer_id,created_at DESC);
CREATE TABLE order_items (
  id INTEGER PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  name TEXT NOT NULL,
  sku TEXT NOT NULL,
  color TEXT NOT NULL,
  size TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity>0),
  price_cents INTEGER NOT NULL CHECK(price_cents>=0)
) STRICT;
CREATE INDEX order_lines ON order_items(order_id);
