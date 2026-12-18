ALTER TABLE variants ADD COLUMN reserved INTEGER NOT NULL DEFAULT 0 CHECK(reserved BETWEEN 0 AND stock);
ALTER TABLE orders ADD COLUMN checkout TEXT CHECK(checkout IS NULL OR json_valid(checkout));
ALTER TABLE orders ADD COLUMN subtotal_cents INTEGER;
ALTER TABLE orders ADD COLUMN shipping_cents INTEGER;
ALTER TABLE orders ADD COLUMN shipping_label TEXT;
ALTER TABLE orders ADD COLUMN delivery_days INTEGER;
ALTER TABLE orders ADD COLUMN delivery_address TEXT;
ALTER TABLE orders ADD COLUMN expires INTEGER;
ALTER TABLE orders ADD COLUMN reconcile_after INTEGER;
ALTER TABLE orders ADD COLUMN payment_url TEXT;
ALTER TABLE orders ADD COLUMN payment_claim INTEGER;
ALTER TABLE orders ADD COLUMN payment_id TEXT;
ALTER TABLE orders ADD COLUMN tracking TEXT;
ALTER TABLE orders ADD COLUMN needs_review INTEGER NOT NULL DEFAULT 0;
ALTER TABLE order_items ADD COLUMN variant_id TEXT REFERENCES variants(id);
CREATE UNIQUE INDEX order_payment ON orders(payment_id) WHERE payment_id IS NOT NULL;
CREATE INDEX checkout_expiry ON orders(expires) WHERE status='pending';

CREATE TABLE checkout_quotes (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL,
  cart TEXT NOT NULL,
  address_id TEXT NOT NULL,
  address TEXT NOT NULL,
  items TEXT NOT NULL,
  options TEXT NOT NULL
) STRICT;
CREATE INDEX quote_expiry ON checkout_quotes(expires);

CREATE TABLE payment_events (
  payment_id TEXT NOT NULL,
  state TEXT NOT NULL,
  order_id TEXT NOT NULL REFERENCES orders(id),
  PRIMARY KEY(payment_id,state)
) STRICT;

CREATE TABLE order_history (
  id INTEGER PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  status TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX order_history_order ON order_history(order_id,id);

CREATE TRIGGER checkout_start AFTER INSERT ON orders WHEN NEW.checkout IS NOT NULL
BEGIN
  INSERT INTO order_items(order_id,name,sku,color,size,quantity,price_cents,variant_id)
  SELECT NEW.id,p.name,v.sku,v.color,v.size,json_extract(line.value,'$.quantity'),p.price_cents,v.id
  FROM json_each(NEW.checkout) line
  JOIN variants v ON v.id=json_extract(line.value,'$.id')
  JOIN products p ON p.id=v.product_id
  WHERE p.status='published' AND p.price_cents=json_extract(line.value,'$.price_cents');
  SELECT CASE WHEN changes() <> json_array_length(NEW.checkout) THEN RAISE(ABORT,'checkout_changed') END;
  UPDATE variants SET reserved=reserved+(
    SELECT i.quantity FROM order_items i WHERE i.order_id=NEW.id AND i.variant_id=variants.id
  ) WHERE id IN (SELECT variant_id FROM order_items WHERE order_id=NEW.id);
  INSERT INTO order_history(order_id,status) VALUES(NEW.id,NEW.status);
END;

CREATE TRIGGER checkout_transition AFTER UPDATE OF status ON orders
WHEN NEW.checkout IS NOT NULL AND NEW.status<>OLD.status
BEGIN
  SELECT CASE WHEN NOT (
    (OLD.status='pending' AND NEW.status IN ('paid','cancelled')) OR
    (OLD.status='paid' AND NEW.status IN ('preparing','refunded')) OR
    (OLD.status='preparing' AND NEW.status IN ('shipped','refunded')) OR
    (OLD.status='shipped' AND NEW.status IN ('delivered','refunded')) OR
    (OLD.status='delivered' AND NEW.status='refunded')
  ) THEN RAISE(ABORT,'order_transition') END;
  UPDATE variants SET reserved=reserved-(
    SELECT i.quantity FROM order_items i WHERE i.order_id=NEW.id AND i.variant_id=variants.id
  ) WHERE OLD.status='pending' AND id IN (SELECT variant_id FROM order_items WHERE order_id=NEW.id);
  INSERT INTO stock_movements(request_id,variant_id,delta,reason)
  SELECT NEW.id || ':' || id,variant_id,-quantity,'Pedido ' || NEW.number
  FROM order_items WHERE order_id=NEW.id AND OLD.status='pending' AND NEW.status='paid';
  INSERT INTO order_history(order_id,status) VALUES(NEW.id,NEW.status);
END;
