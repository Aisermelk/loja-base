-- Modelo Loja | Vitrine, cupons, retirada no local, entrega local por bairro e prazo opcional.
-- O modelo e as configurações simples ficam em integration_settings (store_mode, pickup, pix, wa_messages).

-- Entrega local: o CEP do endereço passa a ser opcional (o valor vem do bairro).
CREATE TABLE addresses_next (
  id TEXT PRIMARY KEY NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL,
  postal_code TEXT NOT NULL CHECK(postal_code='' OR (length(postal_code)=8 AND postal_code NOT GLOB '*[^0-9]*')),
  street TEXT NOT NULL,
  number TEXT NOT NULL,
  extra TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT NOT NULL CHECK(length(state)=2),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1))
) STRICT;
INSERT INTO addresses_next SELECT id,customer_id,recipient,postal_code,street,number,extra,district,city,state,is_default FROM addresses;
DROP TABLE addresses;
ALTER TABLE addresses_next RENAME TO addresses;
CREATE INDEX address_owner ON addresses(customer_id);
CREATE UNIQUE INDEX one_default_address ON addresses(customer_id) WHERE is_default=1;
CREATE TRIGGER default_address_after_delete AFTER DELETE ON addresses WHEN OLD.is_default=1
BEGIN
  UPDATE addresses SET is_default=1 WHERE id=(
    SELECT id FROM addresses WHERE customer_id=OLD.customer_id ORDER BY rowid LIMIT 1
  );
END;

-- Tabela por estado: só os estados cadastrados aparecem; o prazo é opcional.
CREATE TABLE state_freight_next (
  state TEXT PRIMARY KEY NOT NULL CHECK(length(state)=2),
  cents INTEGER NOT NULL CHECK(cents BETWEEN 0 AND 99999999),
  days INTEGER CHECK(days IS NULL OR days BETWEEN 1 AND 90)
) STRICT;
INSERT INTO state_freight_next SELECT state,cents,days FROM state_freight;
DROP TABLE state_freight;
ALTER TABLE state_freight_next RENAME TO state_freight;

-- Entrega local: bairros atendidos, com valor e prazo opcional em texto ("mesmo dia").
CREATE TABLE delivery_districts (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
  name_key TEXT NOT NULL UNIQUE,
  cents INTEGER NOT NULL CHECK(cents BETWEEN 0 AND 99999999),
  eta TEXT NOT NULL DEFAULT '' CHECK(length(eta) <= 40)
) STRICT;

-- Cupons: com código (code) ou automáticos (code NULL). Desconto em % (amount 1–100) ou em centavos.
-- Os usos são reservados ao criar o pedido, confirmados no pagamento e devolvidos no cancelamento.
CREATE TABLE coupons (
  id TEXT PRIMARY KEY NOT NULL,
  code TEXT COLLATE NOCASE CHECK(code IS NULL OR (length(code) BETWEEN 3 AND 30 AND code NOT GLOB '*[^A-Za-z0-9_-]*')),
  label TEXT NOT NULL CHECK(length(trim(label)) BETWEEN 1 AND 60),
  kind TEXT NOT NULL CHECK(kind IN ('percent','fixed')),
  amount INTEGER NOT NULL CHECK(amount > 0 AND (kind <> 'percent' OR amount <= 100)),
  min_cents INTEGER NOT NULL DEFAULT 0 CHECK(min_cents BETWEEN 0 AND 99999999),
  max_uses INTEGER CHECK(max_uses IS NULL OR max_uses BETWEEN 1 AND 999999),
  used INTEGER NOT NULL DEFAULT 0 CHECK(used >= 0),
  reserved INTEGER NOT NULL DEFAULT 0 CHECK(reserved >= 0),
  expires_on TEXT CHECK(expires_on IS NULL OR expires_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE UNIQUE INDEX coupons_code ON coupons(code) WHERE code IS NOT NULL;

ALTER TABLE checkout_quotes ADD COLUMN coupon TEXT CHECK(coupon IS NULL OR json_valid(coupon));
ALTER TABLE orders ADD COLUMN channel TEXT NOT NULL DEFAULT 'checkout' CHECK(channel IN ('checkout','vitrine'));
ALTER TABLE orders ADD COLUMN delivery_kind TEXT CHECK(delivery_kind IS NULL OR delivery_kind IN ('pickup','local','national'));
ALTER TABLE orders ADD COLUMN coupon_id TEXT;
ALTER TABLE orders ADD COLUMN coupon_code TEXT;
ALTER TABLE orders ADD COLUMN discount_cents INTEGER NOT NULL DEFAULT 0 CHECK(discount_cents >= 0);
-- Link secreto da página do pedido da vitrine (só o resumo SHA-256 fica no banco).
ALTER TABLE orders ADD COLUMN public_digest TEXT;
ALTER TABLE orders ADD COLUMN paid_notice_at INTEGER;
ALTER TABLE orders ADD COLUMN help_at INTEGER;
CREATE UNIQUE INDEX orders_public ON orders(public_digest) WHERE public_digest IS NOT NULL;
CREATE INDEX orders_coupon ON orders(coupon_id) WHERE coupon_id IS NOT NULL;

-- Pedido da vitrine: não reserva estoque (só confere o saldo); o estoque baixa quando a loja marca como pago.
DROP TRIGGER checkout_start;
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

-- Retirada: pago → pronto para retirar (preparing) → retirado (delivered).
-- Entrega local: pago → saiu para entrega (shipped) → entregue. Vitrine: cancelar depois de pago devolve o estoque.
DROP TRIGGER checkout_transition;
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

-- A loja só recebe aviso automático de pedidos pagos pelo checkout (na vitrine é ela quem marca).
DROP TRIGGER enqueue_paid_order_notifications;
CREATE TRIGGER enqueue_paid_order_notifications AFTER UPDATE OF status ON orders
WHEN OLD.status='pending' AND NEW.status='paid' AND NEW.checkout IS NOT NULL AND NEW.channel='checkout'
BEGIN
  INSERT OR IGNORE INTO order_notifications(order_id,recipient) VALUES (NEW.id,'store');
  INSERT OR IGNORE INTO order_notifications(order_id,recipient)
  SELECT NEW.id,'buyer' FROM order_whatsapp_contacts WHERE order_id=NEW.id;
END;

-- Cupom: reserva um uso ao criar o pedido; recusa se pausado, vencido ou esgotado.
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
