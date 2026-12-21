-- Pedidos passam a aceitar o Asaas como checkout. O SQLite não altera um CHECK: a tabela é recriada
-- com as mesmas colunas, linhas, rowid (usado na paginação), índices e gatilhos.
-- payment_ref guarda a referência da sessão de pagamento no provedor (o checkout do Asaas).
PRAGMA defer_foreign_keys = on;

CREATE TABLE orders_new (
  id TEXT PRIMARY KEY NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('pending','paid','preparing','shipped','delivered','cancelled','refunded')),
  total_cents INTEGER NOT NULL CHECK(total_cents>=0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
, checkout TEXT CHECK(checkout IS NULL OR json_valid(checkout)), subtotal_cents INTEGER, shipping_cents INTEGER, shipping_label TEXT, delivery_days INTEGER, delivery_address TEXT, expires INTEGER, reconcile_after INTEGER, payment_url TEXT, payment_claim INTEGER, payment_id TEXT, tracking TEXT, needs_review INTEGER NOT NULL DEFAULT 0, payment_provider TEXT NOT NULL DEFAULT 'mercado_pago'
  CHECK(payment_provider IN ('mercado_pago','infinitepay','asaas')), channel TEXT NOT NULL DEFAULT 'checkout' CHECK(channel IN ('checkout','vitrine')), delivery_kind TEXT CHECK(delivery_kind IS NULL OR delivery_kind IN ('pickup','local','national')), coupon_id TEXT, coupon_code TEXT, discount_cents INTEGER NOT NULL DEFAULT 0 CHECK(discount_cents >= 0), public_digest TEXT, paid_notice_at INTEGER, help_at INTEGER, payment_ref TEXT) STRICT;

INSERT INTO orders_new(rowid,id,customer_id,number,status,total_cents,created_at,checkout,subtotal_cents,shipping_cents,shipping_label,delivery_days,delivery_address,expires,reconcile_after,payment_url,payment_claim,payment_id,tracking,needs_review,payment_provider,channel,delivery_kind,coupon_id,coupon_code,discount_cents,public_digest,paid_notice_at,help_at)
SELECT rowid,id,customer_id,number,status,total_cents,created_at,checkout,subtotal_cents,shipping_cents,shipping_label,delivery_days,delivery_address,expires,reconcile_after,payment_url,payment_claim,payment_id,tracking,needs_review,payment_provider,channel,delivery_kind,coupon_id,coupon_code,discount_cents,public_digest,paid_notice_at,help_at FROM orders;

DROP TABLE orders;
ALTER TABLE orders_new RENAME TO orders;

CREATE INDEX customer_orders ON orders(customer_id,created_at DESC);

CREATE UNIQUE INDEX order_payment ON orders(payment_id) WHERE payment_id IS NOT NULL;

CREATE INDEX checkout_expiry ON orders(expires) WHERE status='pending';

CREATE UNIQUE INDEX orders_public ON orders(public_digest) WHERE public_digest IS NOT NULL;

CREATE INDEX orders_coupon ON orders(coupon_id) WHERE coupon_id IS NOT NULL;

CREATE TRIGGER checkout_start AFTER INSERT ON orders WHEN NEW.checkout IS NOT NULL
BEGIN
  INSERT INTO order_items(order_id,name,sku,color,size,quantity,price_cents,variant_id,note)
  SELECT NEW.id,p.name,v.sku,v.color,v.size,json_extract(line.value,'$.quantity'),p.price_cents,v.id,
    coalesce(json_extract(line.value,'$.note'),'')
  FROM json_each(NEW.checkout) line
  JOIN variants v ON v.id=json_extract(line.value,'$.id')
  JOIN products p ON p.id=v.product_id
  WHERE p.status='published' AND p.price_cents=json_extract(line.value,'$.price_cents');
  SELECT CASE WHEN changes() <> json_array_length(NEW.checkout) THEN RAISE(ABORT,'checkout_changed') END;
  SELECT CASE WHEN NEW.channel='vitrine' AND EXISTS (
    SELECT 1 FROM order_items i JOIN variants v ON v.id=i.variant_id WHERE i.order_id=NEW.id
    GROUP BY v.id HAVING SUM(i.quantity) > MAX(v.stock - v.reserved)
  ) THEN RAISE(ABORT,'checkout_changed') END;
  UPDATE variants SET reserved=reserved+(
    SELECT SUM(i.quantity) FROM order_items i WHERE i.order_id=NEW.id AND i.variant_id=variants.id
  ) WHERE NEW.channel='checkout' AND id IN (SELECT variant_id FROM order_items WHERE order_id=NEW.id);
  INSERT INTO order_history(order_id,status) VALUES(NEW.id,NEW.status);
END;

CREATE TRIGGER checkout_transition AFTER UPDATE OF status ON orders
WHEN NEW.checkout IS NOT NULL AND NEW.status<>OLD.status
BEGIN
  SELECT CASE WHEN NOT (
    (OLD.status='pending' AND NEW.status IN ('paid','cancelled')) OR
    (OLD.status='paid' AND NEW.status IN ('preparing','shipped','refunded')) OR
    (OLD.status='preparing' AND NEW.status IN ('shipped','delivered','refunded')) OR
    (OLD.status='shipped' AND NEW.status IN ('delivered','refunded')) OR
    (OLD.status='delivered' AND NEW.status='refunded') OR
    (NEW.channel='vitrine' AND OLD.status IN ('paid','preparing') AND NEW.status='cancelled')
  ) THEN RAISE(ABORT,'order_transition') END;
  UPDATE variants SET reserved=reserved-(
    SELECT SUM(i.quantity) FROM order_items i WHERE i.order_id=NEW.id AND i.variant_id=variants.id
  ) WHERE OLD.status='pending' AND NEW.channel='checkout' AND id IN (SELECT variant_id FROM order_items WHERE order_id=NEW.id);
  INSERT INTO stock_movements(request_id,variant_id,delta,reason)
  SELECT NEW.id || ':' || id,variant_id,-quantity,'Pedido ' || NEW.number
  FROM order_items WHERE order_id=NEW.id AND OLD.status='pending' AND NEW.status='paid';
  INSERT INTO stock_movements(request_id,variant_id,delta,reason)
  SELECT NEW.id || ':' || id || ':volta',variant_id,quantity,'Pedido ' || NEW.number || ' cancelado'
  FROM order_items WHERE order_id=NEW.id AND OLD.status IN ('paid','preparing') AND NEW.status='cancelled';
  INSERT INTO order_history(order_id,status) VALUES(NEW.id,NEW.status);
END;

CREATE TRIGGER enqueue_paid_order_notifications AFTER UPDATE OF status ON orders
WHEN OLD.status='pending' AND NEW.status='paid' AND NEW.checkout IS NOT NULL AND NEW.channel='checkout'
BEGIN
  INSERT OR IGNORE INTO order_notifications(order_id,recipient) VALUES (NEW.id,'store');
  INSERT OR IGNORE INTO order_notifications(order_id,recipient)
  SELECT NEW.id,'buyer' FROM order_whatsapp_contacts WHERE order_id=NEW.id;
END;

CREATE TRIGGER coupon_reserve AFTER INSERT ON orders WHEN NEW.coupon_id IS NOT NULL
BEGIN
  UPDATE coupons SET reserved=reserved+1 WHERE id=NEW.coupon_id AND active=1
    AND (max_uses IS NULL OR used+reserved < max_uses)
    AND (expires_on IS NULL OR expires_on >= date('now','-3 hours'));
  SELECT CASE WHEN changes()=0 THEN RAISE(ABORT,'coupon_unavailable') END;
END;

CREATE TRIGGER coupon_settle AFTER UPDATE OF status ON orders
WHEN NEW.coupon_id IS NOT NULL AND OLD.status='pending' AND NEW.status<>'pending'
BEGIN
  UPDATE coupons SET reserved=max(reserved-1,0), used=used+(NEW.status='paid') WHERE id=NEW.coupon_id;
END;

CREATE TRIGGER coupon_return AFTER UPDATE OF status ON orders
WHEN NEW.coupon_id IS NOT NULL AND OLD.status IN ('paid','preparing') AND NEW.status='cancelled'
BEGIN
  UPDATE coupons SET used=max(used-1,0) WHERE id=NEW.coupon_id;
END;

CREATE TRIGGER order_counter_advance AFTER INSERT ON orders
WHEN NEW.number NOT GLOB '*[^0-9]*' AND NEW.number <> ''
BEGIN
  UPDATE order_counter SET last = CAST(NEW.number AS INTEGER) WHERE id = 1 AND last < CAST(NEW.number AS INTEGER);
END;

CREATE UNIQUE INDEX orders_payment_ref ON orders(payment_provider,payment_ref) WHERE payment_ref IS NOT NULL;

PRAGMA defer_foreign_keys = off;
