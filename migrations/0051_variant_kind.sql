-- Tipo é um campo da variação, separado do Tamanho (ex.: Tipo "Loja", "Catálogo"). Tamanho passa a ser opcional:
-- cada variação precisa de tamanho ou tipo. O SQLite não altera CHECK/UNIQUE: a tabela é recriada com as mesmas
-- colunas, linhas e rowid (ordem de cadastro). Os gatilhos que usam variants são recriados iguais; no pedido,
-- order_items.size guarda "tamanho tipo" juntos, para as telas de pedido seguirem como estão.
-- Para trocar a tabela sem quebrar as chaves, as duas tabelas que apontam para variants (stock_movements e
-- order_items) são copiadas, recriadas iguais depois da troca e recebem as mesmas linhas e ids.
PRAGMA defer_foreign_keys = on;

DROP TRIGGER IF EXISTS move_stock;
DROP TRIGGER IF EXISTS order_item_active_variant;
DROP TRIGGER IF EXISTS order_item_cost;
DROP TRIGGER IF EXISTS checkout_transition;
DROP TRIGGER IF EXISTS checkout_start;

CREATE TABLE copy_moves AS SELECT * FROM stock_movements;
CREATE TABLE copy_items AS SELECT * FROM order_items;
DROP TABLE stock_movements;
DROP TABLE order_items;

CREATE TABLE variants_new (
  id TEXT PRIMARY KEY NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  sku TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(sku)) BETWEEN 1 AND 48),
  color TEXT NOT NULL CHECK (length(trim(color)) BETWEEN 1 AND 40),
  size TEXT NOT NULL DEFAULT '' CHECK (length(size) <= 16),
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock BETWEEN 0 AND 999999),
  reserved INTEGER NOT NULL DEFAULT 0 CHECK(reserved BETWEEN 0 AND stock),
  removed_at TEXT,
  price_cents INTEGER CHECK (price_cents IS NULL OR price_cents BETWEEN 1 AND 99999999),
  monthly_cents INTEGER CHECK (monthly_cents IS NULL OR monthly_cents BETWEEN 1 AND 99999999),
  compare_at_cents INTEGER CHECK (compare_at_cents IS NULL OR compare_at_cents >= 1),
  kind TEXT NOT NULL DEFAULT '' CHECK (length(kind) <= 40),
  CHECK (trim(size) <> '' OR trim(kind) <> ''),
  UNIQUE (product_id, color, size, kind)
) STRICT;

INSERT INTO variants_new(rowid,id,product_id,sku,color,size,stock,reserved,removed_at,price_cents,monthly_cents,compare_at_cents,kind)
SELECT rowid,id,product_id,sku,color,size,stock,reserved,removed_at,price_cents,monthly_cents,compare_at_cents,'' FROM variants;

DROP TABLE variants;
ALTER TABLE variants_new RENAME TO variants;

CREATE TABLE stock_movements (
  id INTEGER PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  variant_id TEXT NOT NULL REFERENCES variants(id),
  delta INTEGER NOT NULL CHECK (delta <> 0 AND abs(delta) <= 999999),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 160),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
INSERT INTO stock_movements(id,request_id,variant_id,delta,reason,created_at)
SELECT id,request_id,variant_id,delta,reason,created_at FROM copy_moves;
CREATE INDEX movements_variant ON stock_movements(variant_id, id DESC);

CREATE TABLE order_items (
  id INTEGER PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  name TEXT NOT NULL,
  sku TEXT NOT NULL,
  color TEXT NOT NULL,
  size TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity>0),
  price_cents INTEGER NOT NULL CHECK(price_cents>=0),
  variant_id TEXT REFERENCES variants(id),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 120),
  cost_cents INTEGER,
  monthly_cents INTEGER NOT NULL DEFAULT 0 CHECK (monthly_cents >= 0)
) STRICT;
INSERT INTO order_items(id,order_id,name,sku,color,size,quantity,price_cents,variant_id,note,cost_cents,monthly_cents)
SELECT id,order_id,name,sku,color,size,quantity,price_cents,variant_id,note,cost_cents,monthly_cents FROM copy_items;
CREATE INDEX order_lines ON order_items(order_id);

DROP TABLE copy_moves;
DROP TABLE copy_items;

-- Produtos marcados como "Tipo" (0049/0050): o que estava em Tamanho vira Tipo.
UPDATE variants SET kind=size, size='' WHERE product_id IN (SELECT id FROM products WHERE option_label IS NOT NULL);

CREATE TRIGGER move_stock AFTER INSERT ON stock_movements
BEGIN
  UPDATE variants SET stock = stock + NEW.delta WHERE id = NEW.variant_id;
END;

CREATE TRIGGER order_item_active_variant BEFORE INSERT ON order_items
WHEN EXISTS (SELECT 1 FROM variants WHERE id=NEW.variant_id AND removed_at IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT,'checkout_changed');
END;

CREATE TRIGGER order_item_cost AFTER INSERT ON order_items WHEN NEW.cost_cents IS NULL AND NEW.variant_id IS NOT NULL
BEGIN
  UPDATE order_items SET cost_cents=(
    SELECT p.cost_cents FROM variants v JOIN products p ON p.id=v.product_id WHERE v.id=NEW.variant_id
  ) WHERE id=NEW.id;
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

CREATE TRIGGER checkout_start AFTER INSERT ON orders WHEN NEW.checkout IS NOT NULL
BEGIN
  INSERT INTO order_items(order_id,name,sku,color,size,quantity,price_cents,variant_id,note,monthly_cents)
  SELECT NEW.id,p.name,v.sku,v.color,trim(v.size || ' ' || v.kind),json_extract(line.value,'$.quantity'),coalesce(v.price_cents,p.price_cents),v.id,
    coalesce(json_extract(line.value,'$.note'),''),coalesce(v.monthly_cents,p.monthly_cents,0)
  FROM json_each(NEW.checkout) line
  JOIN variants v ON v.id=json_extract(line.value,'$.id')
  JOIN products p ON p.id=v.product_id
  WHERE p.status='published' AND coalesce(v.price_cents,p.price_cents)=json_extract(line.value,'$.price_cents');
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
